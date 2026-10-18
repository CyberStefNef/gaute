import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { Catalogue } from '../src/lib/domain';
import { withExpansion } from '../src/lib/catalogue';
import { cityForVenue } from '../src/lib/cities';
import { withNewerVenueLocation } from '../src/lib/venue-location';
import { publicPriceSource } from '../src/lib/public-prices';
import retiredVenueIds from '../src/data/retired-venue-ids.json';

const retiredIds = new Set(retiredVenueIds);

function save(file: string, catalogue: Catalogue) {
  const temporary = `${file}.${randomUUID()}.tmp`;
  writeFileSync(temporary, JSON.stringify(catalogue));
  renameSync(temporary, file);
}

// Maintain one seed per city for the app, and a complete API export. This avoids
// bundling the expansion data twice as each catalogue grows to city-wide size.
export function writeCatalogueFiles(
  catalogue: Catalogue,
  directory = path.resolve('src/data'),
): Catalogue {
  const seedFile = path.join(directory, 'oslo.json');
  const previous = existsSync(seedFile)
    ? (JSON.parse(readFileSync(seedFile, 'utf8')) as Catalogue)
    : undefined;
  const venues = new Map(
    previous?.venues.filter((venue) => !retiredIds.has(venue.id)).map((venue) => [venue.id, venue]),
  );
  for (const venue of catalogue.venues.filter(
    (venue) => cityForVenue(venue).id === 'oslo' && !retiredIds.has(venue.id),
  )) {
    const reviewed = venues.get(venue.id);
    // A development service may still hold an older SQLite archive. Its
    // imported observations must not erase independent reviews or discoveries
    // already saved in the city seed.
    const priceAuthority = (row: typeof venue) =>
      row.offers.some((offer) => offer.sourceKind === 'menu')
        ? 2
        : row.offers.some((offer) => offer.sourceKind === 'guide' && !!publicPriceSource(offer))
          ? 1
          : 0;
    if (reviewed && venue.offers.length > 0 && priceAuthority(reviewed) > priceAuthority(venue)) {
      venues.set(venue.id, withNewerVenueLocation(reviewed, venue));
      continue;
    }
    const observation = (row: typeof venue) =>
      Math.max(
        -Infinity,
        ...[
          row.menuCheckedAt,
          row.openingHours?.checkedAt,
          ...row.offers.map((offer) => offer.checkedAt),
          ...(row.notices || []).map((notice) => notice.checkedAt),
        ]
          .map((value) => Date.parse(value || ''))
          .filter(Number.isFinite),
      );
    const preferred = !reviewed || observation(venue) >= observation(reviewed) ? venue : reviewed;
    venues.set(
      venue.id,
      withNewerVenueLocation(withNewerVenueLocation(preferred, reviewed), venue),
    );
  }
  const oslo = { ...catalogue, venues: [...venues.values()] };
  const assembled = withExpansion(oslo);
  const dates = [
    Date.parse(catalogue.fetchedAt),
    ...assembled.venues.flatMap((venue) => [
      ...venue.offers.map((offer) => Date.parse(offer.checkedAt)),
      ...(venue.openingHours ? [Date.parse(venue.openingHours.checkedAt)] : []),
      ...(venue.notices || []).map((notice) => Date.parse(notice.checkedAt)),
      Date.parse(venue.locationCheckedAt || ''),
      Date.parse(venue.googleMapsCheckedAt || ''),
      Date.parse(venue.availability?.checkedAt || ''),
      Date.parse(venue.beerService?.checkedAt || ''),
    ]),
  ].filter(Number.isFinite);
  if (dates.length) assembled.fetchedAt = new Date(Math.max(...dates)).toISOString();
  save(path.join(directory, 'oslo.json'), oslo);
  save(path.join(directory, 'catalogue.json'), assembled);
  return assembled;
}
