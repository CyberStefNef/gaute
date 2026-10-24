import type { City, CityId, Currency } from './cities';
import type { AlcoholLicenceReference } from './alcohol-licences';
import type { MunicipalAlcoholEvidence } from './municipal-alcohol-evidence';
import type {
  SwedishAlcoholLicenceReference,
  SwedishAlcoholReview,
} from './swedish-alcohol-licences';
import { validPriceEstimate } from './price-estimates';
import { restrictedVenue } from './venue-access';
import { validUndatedPrice, validVolumeEstimate } from './serving-evidence';
import type { VenueClassification } from './venue-classification';
export type { VenueClassification } from './venue-classification';
export type BeerType = { id: string; name: string; aliases: string[] };
export type PriceEstimate = {
  low: number;
  high: number;
  basis: string;
  confidence: 'low' | 'medium';
  sources: string[];
};
export type VolumeEstimate = {
  basis: string;
  confidence: 'low' | 'medium';
  sources: string[];
  alternativesMl: number[];
};
export type Offer = {
  beerTypeId?: string;
  menuBeer?: string;
  id: string;
  beer: string;
  price: number;
  ml: number;
  checkedAt: string;
  condition: string;
  source?: string;
  sourceKind: 'guide' | 'menu' | 'imported';
  sourcePublishedAt?: string;
  sourceObservedAt?: string;
  sourceDateUnknown?: true;
  currency?: Currency;
  priceEstimate?: PriceEstimate;
  volumeEstimate?: VolumeEstimate;
};
export type UnsizedPrice = Omit<Offer, 'ml' | 'priceEstimate' | 'volumeEstimate'> & {
  source: string;
};
export type Venue = {
  city?: CityId;
  id: string;
  name: string;
  address: string;
  latitude: number | null;
  longitude: number | null;
  aliases?: string[];
  alcoholLicences?: AlcoholLicenceReference[];
  municipalAlcoholEvidence?: MunicipalAlcoholEvidence[];
  swedishAlcoholLicences?: SwedishAlcoholLicenceReference[];
  swedishAlcoholReview?: SwedishAlcoholReview;
  venueClassification?: VenueClassification;
  locationSource?: string;
  locationCheckedAt?: string;
  locationPrecision?: 'entrance' | 'venue' | 'address' | 'building' | 'premises';
  locationNotes?: string;
  googleMapsUrl?: string;
  googlePlaceId?: string;
  googleMapsCheckedAt?: string;
  googleMapsSource?: string;
  googleMapsKind?: 'venue' | 'premises';
  googleMapsNotes?: string;
  access?: {
    type:
      | 'public'
      | 'students'
      | 'members-and-guests'
      | 'private-booking'
      | 'event-admission'
      | 'customers-only'
      | 'not-a-venue'
      | 'unknown';
    source: string;
    checkedAt: string;
    notes: string;
  };
  availability?: {
    status: 'open' | 'temporarily-closed' | 'permanently-closed';
    checkedAt: string;
    source: string;
    notes?: string;
  };
  beerService?: { status: 'confirmed'; source: string; checkedAt: string; notes?: string };
  offers: Offer[];
  unsizedPrices?: UnsizedPrice[];
  menuUrl?: string;
  menuStatus?: string;
  menuCheckedAt?: string;
  evidenceUrl?: string;
  reviewNotes?: string;
  discoveryUrl?: string;
  discoveryWebsite?: string;
  discoveryMenuUrl?: string;
  discoveryReviewStatus?: 'pending' | 'reviewed';
  website?: string;
  openingHours?: {
    text: string;
    source: string;
    sourceKind: 'official' | 'listing' | 'osm';
    checkedAt: string;
    notes?: string;
  };
  notices?: { text: string; source: string; checkedAt: string }[];
};
export type Catalogue = {
  cities?: City[];
  fetchedAt: string;
  venues: Venue[];
  source: string;
  beerTypes?: BeerType[];
};
export type PlannedBeer = {
  kind?: 'bar';
  beerCounts?: Record<string, number>;
  id: string;
  venueId: string;
  venue: string;
  beer: string;
  price: number;
  ml: number;
  done: boolean;
  note: string;
  condition: string;
  source?: string;
  sourceKind?: Offer['sourceKind'];
  sourcePublishedAt?: string;
  sourceObservedAt?: string;
  sourceDateUnknown?: true;
  addedAt: string;
  city?: CityId;
  currency?: Currency;
  priceEstimate?: PriceEstimate;
  volumeEstimate?: VolumeEstimate;
};
export const perHalf = (offer: Pick<Offer, 'price' | 'ml'>) => (offer.price * 500) / offer.ml;
const moneyFormatter = new Intl.NumberFormat('nb-NO', { maximumFractionDigits: 1 });
export const money = (value: number) => moneyFormatter.format(value);
// A search checks thousands of offers. Reuse ICU formatters and the last
// clock reading per zone instead of allocating native formatters per offer.
const clocks = new Map<
  string,
  {
    formatter: Intl.DateTimeFormat;
    timestamp?: number;
    value?: { day: number; minute: number };
  }
>();
export function osloClock(date: Date, timeZone = 'Europe/Oslo') {
  let clock = clocks.get(timeZone);
  if (!clock) {
    clock = {
      formatter: new Intl.DateTimeFormat('en-GB', {
        timeZone,
        weekday: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }),
    };
    clocks.set(timeZone, clock);
  }
  const timestamp = date.getTime();
  if (clock.timestamp === timestamp && clock.value) return clock.value;
  const p = clock.formatter.formatToParts(date);
  clock.timestamp = timestamp;
  clock.value = {
    day: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(
      p.find((x) => x.type === 'weekday')!.value,
    ),
    minute:
      Number(p.find((x) => x.type === 'hour')!.value) * 60 +
      Number(p.find((x) => x.type === 'minute')!.value),
  };
  return clock.value;
}
const days = ['sondag', 'mandag', 'tirsdag', 'onsdag', 'torsdag', 'fredag', 'lordag'];
function conditionText(value: string): string {
  let text = value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ø/g, 'o');
  const aliases = [
    ['sunday', 'sun', 'son'],
    ['monday', 'mon', 'man'],
    ['tuesday', 'tue', 'tisdag', 'tis', 'tir'],
    ['wednesday', 'wed', 'ons'],
    ['thursday', 'thu', 'tor'],
    ['friday', 'fri', 'fre'],
    ['saturday', 'sat', 'lor'],
  ];
  aliases.forEach((words, day) => {
    text = text.replace(new RegExp('\\b(?:' + words.join('|') + ')(?=\\W|\\d|$)', 'g'), days[day]);
  });
  return text;
}
// Unknown conditions are deliberately not treated as valid deals.
export function eligible(offer: Offer, date: Date, regularOnly = false): boolean {
  if (!(offer.price > 0 && offer.ml > 0)) return false;
  if (!validPriceEstimate(offer.priceEstimate, offer.price)) return false;
  if (!validVolumeEstimate(offer.volumeEstimate)) return false;
  if (!validUndatedPrice(offer) || offer.sourceDateUnknown) return false;
  const c = conditionText(offer.condition);
  if (/sold out|out of stock|slutsald|utsald|utsolgt|udsolgt/.test(c)) return false;
  if (/historical|historic price|current price unconfirmed|historisk|tidigare pris/.test(c))
    return false;
  if (
    /restaurant[- ]only|meal required|food purchase required|student|studerend|studiepris|medlem|vennepris|\b(?:members?|memberships?)\b|nightpay|loyalty|ticket|entry|admission|billet|entr[eé]|inngang|intrade|indgang|aldersgr|\bage\s*\d|\b\d{2}\+|years? old|private|privat|selskab|reserv|booking|gruppe|group|minimum|\bmin\.?\s*\d|season|sasong|sæson|saeson|selected dates?/.test(
      c,
    )
  )
    return false;
  // A weekday/time match alone cannot resolve a seasonal or dated offer.
  if (
    /januar|februar|march|mars|marts|april|\bmay\b|\bmaj\b|\bmai\b|juni?|july|juli|august|september|october|oktober|november|december|desember|\b\d{4}[-/]\d{1,2}\b|\b\d{1,2}\/\d{1,2}\b/.test(
      c,
    )
  )
    return false;
  // Older clients do not understand estimate metadata. The distinct condition
  // keeps inferred amounts out of their ordinary-price comparisons as well.
  const estimated = !!offer.priceEstimate;
  if (
    estimated &&
    (!/\bordinary service\b/.test(c) || /beer service unconfirmed|access unconfirmed/.test(c))
  )
    return false;
  const regular = /alltid|ingen annen|utenom happy|ordinær|regular/.test(c);
  if (regular && !estimated) return true;
  if (regularOnly && !estimated) return false;
  // Standalone offers have no city context. The fallback is CET/CEST, which
  // also matches Hamburg/Berlin; EUR itself does not identify a time zone.
  const clock = osloClock(
    date,
    offer.currency === 'SEK'
      ? 'Europe/Stockholm'
      : offer.currency === 'DKK'
        ? 'Europe/Copenhagen'
        : 'Europe/Oslo',
  );
  const named = days.map((d, i) => (c.includes(d) ? i : -1)).filter((i) => i >= 0);
  if (/vardagar|hverdager|hverdage|weekdays/.test(c))
    for (let day = 1; day <= 5; day++) if (!named.includes(day)) named.push(day);
  if (/\bhelger?\b|\bweekends?\b/.test(c))
    for (const day of [0, 6]) if (!named.includes(day)) named.push(day);
  const dayRange = c.match(
    new RegExp('(' + days.join('|') + ')\\s*[-–]\\s*(' + days.join('|') + ')'),
  );
  if (dayRange) {
    const start = days.indexOf(dayRange[1]),
      end = days.indexOf(dayRange[2]);
    for (let d = start; d !== end; d = (d + 1) % 7) if (!named.includes(d)) named.push(d);
  }
  if (named.length && !named.includes(clock.day)) return false;
  const until = c.match(
    /(?:frem til|fram till?|for|till?|innan|before|until)\s*(?:kl\.?\s*)?(\d{1,2})(?:[:.](\d{2}))?/,
  );
  const from = c.match(
    /(?:fran|fra|etter|efter|from|after)\s*(?:kl\.?\s*)?(\d{1,2})(?:[:.](\d{2}))?/,
  );
  const range = c.match(
    /(?:kl\.?\s*|mellom\s*)?(\d{1,2})(?:[:.](\d{2}))?\s*(?:[-–]|og)\s*(\d{1,2})(?:[:.](\d{2}))?/,
  );
  if (
    estimated &&
    regularOnly &&
    (named.length || until || from || range || /happy.?hour|lunch|frokost/.test(c))
  )
    return false;
  if (range) {
    const a = +range[1] * 60 + +(range[2] || 0),
      b = +range[3] * 60 + +(range[4] || 0);
    return b > a ? clock.minute >= a && clock.minute < b : clock.minute >= a || clock.minute < b;
  }
  if (/happy.?hour|lunch|frokost/.test(c) && !until && !from) return false;
  if (until && clock.minute >= +until[1] * 60 + +(until[2] || 0)) return false;
  if (from && clock.minute < +from[1] * 60 + +(from[2] || 0)) return false;
  return !!(
    estimated ||
    named.length ||
    until ||
    from ||
    /hele åpningstiden|til stengetid/.test(c)
  );
}
// Menus suppress older observations. Explicit estimates stay visible as a
// qualified fallback, without reviving the imported/guide records they replaced.
export function authoritativeOffers(venue: Venue): Offer[] {
  if (
    venue.availability?.status === 'temporarily-closed' ||
    venue.availability?.status === 'permanently-closed'
  )
    return [];
  const menu = venue.offers.filter((o) => o.sourceKind === 'menu' && !o.priceEstimate);
  // A menu amount without a quantity cannot inherit a guide's older serving size.
  if (!menu.length && venue.unsizedPrices?.some((price) => price.sourceKind === 'menu')) return [];
  return menu.length ? [...menu, ...venue.offers.filter((o) => o.priceEstimate)] : venue.offers;
}
export function eligibleOffers(venue: Venue, date: Date, regularOnly = false): Offer[] {
  // Showing a restricted venue does not make its prices public walk-in offers.
  if (restrictedVenue(venue)) return [];
  const offers = authoritativeOffers(venue).filter((o) => eligible(o, date, regularOnly));
  const observed = offers.filter((o) => !o.priceEstimate);
  return observed.length ? observed : offers;
}
export function cheapest(
  venue: Venue,
  date: Date,
  regularOnly = false,
  exactHalf = false,
): Offer | undefined {
  return eligibleOffers(venue, date, regularOnly)
    .filter((o) => !exactHalf || (o.ml === 500 && !o.volumeEstimate && !o.priceEstimate))
    .sort((a, b) => perHalf(a) - perHalf(b) || a.price - b.price)[0];
}
export function distanceKm(
  a: { latitude: number; longitude: number },
  b: { latitude: number; longitude: number },
) {
  const r = Math.PI / 180,
    dlat = (b.latitude - a.latitude) * r,
    dlon = (b.longitude - a.longitude) * r;
  const h =
    Math.sin(dlat / 2) ** 2 +
    Math.cos(a.latitude * r) * Math.cos(b.latitude * r) * Math.sin(dlon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}
