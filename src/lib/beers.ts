import aliases from '../data/beer-aliases.json';
import type { BeerType, Catalogue, Offer, Venue } from './domain';
import { compareText } from './sort-text';

// Match writing/serving differences only. Product words such as Lite, Dark,
// alcohol-free and IPA remain part of the identity unless explicitly reviewed.
export function beerNameKey(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/ø/g, 'o')
    .replace(/æ/g, 'ae')
    .replace(/ß/g, 'ss')
    .replace(/[’']/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}
export function cleanBeerLabel(value: string): string {
  return value
    .normalize('NFC')
    .trim()
    .replace(/^\d+(?:[.,]\d+)?\s*(?:l|cl|ml)\s*[-–:]\s*(?:pitcher of\s*)?/i, '')
    .replace(
      /\((?:draught|draft|on tap|tap|nitro|shared pitcher|draught pitcher|shared draught pitcher|\d+(?:[.,]\d+)?\s*(?:cl|ml|l)\s+serving[^)]*)\)/gi,
      ' ',
    )
    .replace(
      /\b(?:shared (?:pitcher|tower)|pitcher|tower|draught|draft|fatøl|fatol|on tap|tap)\b/gi,
      ' ',
    )
    .replace(/\b\d+(?:[.,]\d+)?\s*(?:cl|ml|liter|litre|l)\b/gi, ' ')
    .replace(/\s+0[.,]\d+\.?\s*$/g, '')
    .replace(/[\s,;:–-]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
const reviewed = aliases as BeerType[];
const reviewedIds = new Set(reviewed.map((beer) => beer.id));
const reviewedKeys = new Map<string, BeerType>();
for (const beer of reviewed) {
  for (const label of [beer.name, ...beer.aliases]) {
    const key = beerNameKey(cleanBeerLabel(label));
    const existing = reviewedKeys.get(key);
    if (existing && existing.id !== beer.id) throw new Error('Conflicting beer alias: ' + label);
    reviewedKeys.set(key, beer);
  }
}
function unspecified(key: string): boolean {
  return (
    !key ||
    /\b(?:unknown|ukjent|unspecified|unconfirmed|not (?:published|stated|specified)|rotating|rotation|guest tap|seasonal|ask current|obscured)\b/.test(
      key,
    ) ||
    /^(?:house (?:beer|pils|pilsner|lager|ipa|ale)|husets(?: ol| pils| pilsner| lager| ipa)?|huspils|husol)$/.test(
      key,
    ) ||
    /^(?:pils|pilsner|lager|beer|ol|fatol|ale|bayer|ipa|juicy ipa|west coast ipa|stout|porter|brown ale|saison|lattol|starkol ljus lager)$/.test(
      key,
    )
  );
}
export function resolveBeer(value: string): BeerType | null {
  // An unidentified tap cannot be assigned a specific beer based on its style.
  if (unspecified(beerNameKey(value))) return null;
  const clean = cleanBeerLabel(value);
  const key = beerNameKey(clean);
  const known = reviewedKeys.get(key);
  if (known) return known;
  if (unspecified(key)) return null;
  return { id: 'beer-' + key.replace(/ /g, '-'), name: clean, aliases: [] };
}
export function offerBeerId(offer: Pick<Offer, 'beer' | 'beerTypeId'>): string | null {
  return offer.beerTypeId || resolveBeer(offer.beer)?.id || null;
}

// Normalize both old cached payloads and new imports. Keep original menu text
// alongside the canonical label; never rewrite price, serving or evidence facts.
export function canonicalBeerCatalogue(catalogue: Catalogue): Catalogue {
  const types = new Map<string, BeerType>();
  const resolvedLabels = new Map<string, BeerType | null>();
  for (const beer of catalogue.beerTypes || [])
    types.set(beer.id, { ...beer, aliases: [...beer.aliases] });
  const resolved = catalogue.venues.map((venue) => ({
    venue,
    offers: venue.offers.map((offer) => {
      const raw = offer.menuBeer || offer.beer;
      let inferred = resolvedLabels.get(raw);
      if (inferred === undefined) {
        inferred = resolveBeer(raw);
        resolvedLabels.set(raw, inferred);
      }
      const beer = inferred
        ? (reviewedIds.has(inferred.id) ? inferred : null) ||
          (offer.beerTypeId && types.get(offer.beerTypeId)) ||
          inferred
        : null;
      if (!beer) return { offer, raw, beer: null };
      const existing = types.get(beer.id);
      const labels = new Set([...(existing?.aliases || []), ...beer.aliases, raw]);
      const name = existing?.name || beer.name;
      types.set(beer.id, {
        id: beer.id,
        name,
        aliases: [...labels].filter((label) => label !== name).sort(),
      });
      return { offer, raw, beer };
    }),
  }));
  const used = new Set<string>();
  const venues = resolved.map(({ venue, offers }) => ({
    ...venue,
    offers: offers.map(({ offer, raw, beer }) => {
      if (!beer) {
        const { beerTypeId: _, ...rest } = offer;
        return rest;
      }
      used.add(beer.id);
      const canonical = types.get(beer.id)!;
      return {
        ...offer,
        beer: canonical.name,
        beerTypeId: beer.id,
        ...(raw !== canonical.name ? { menuBeer: raw } : {}),
      };
    }),
  }));
  return {
    ...catalogue,
    venues,
    beerTypes: [...types.values()]
      .filter((beer) => used.has(beer.id))
      .sort((a, b) => compareText(a.name, b.name)),
  };
}

export type BeerOption = { id: string; name: string; aliases: string[]; venues: number };
export function beerOptions(venues: Venue[], types: BeerType[] = []): BeerOption[] {
  const names = new Map(types.map((beer) => [beer.id, beer]));
  const options = new Map<string, BeerOption>();
  for (const venue of venues) {
    if (
      venue.availability?.status === 'temporarily-closed' ||
      venue.availability?.status === 'permanently-closed'
    )
      continue;
    const seen = new Set<string>();
    const menu = venue.offers.filter((offer) => offer.sourceKind === 'menu');
    for (const offer of menu.length ? menu : venue.offers) {
      const id = offerBeerId(offer);
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const beer = names.get(id) || resolveBeer(offer.beer)!;
      const option = options.get(id) || { id, name: beer.name, aliases: beer.aliases, venues: 0 };
      option.venues++;
      options.set(id, option);
    }
  }
  return [...options.values()].sort((a, b) => b.venues - a.venues || compareText(a.name, b.name));
}
export function matchesBeerQuery(
  option: Pick<BeerOption, 'name' | 'aliases'>,
  query: string,
): boolean {
  const words = beerNameKey(query).split(' ').filter(Boolean);
  return [option.name, ...option.aliases].some((label) => {
    const key = beerNameKey(label);
    return words.every((word) => key.includes(word));
  });
}
