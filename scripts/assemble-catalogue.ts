import { writeFileAtomic } from './deploy/atomic-file.mjs';
import { bundledCatalogue } from '../src/lib/catalogue';

// The reviewed city JSON files are the source of truth. Generate the API export
// without rewriting those inputs or consulting an older database snapshot.
const catalogue = structuredClone(bundledCatalogue);
const dates = [
  Date.parse(catalogue.fetchedAt),
  ...catalogue.venues.flatMap((venue) => [
    ...venue.offers.map((offer) => Date.parse(offer.checkedAt)),
    ...(venue.unsizedPrices || []).map((price) => Date.parse(price.checkedAt)),
    Date.parse(venue.availability?.checkedAt || ''),
    Date.parse(venue.access?.checkedAt || ''),
  ]),
].filter(Number.isFinite);
if (dates.length) catalogue.fetchedAt = new Date(Math.max(...dates)).toISOString();
writeFileAtomic('src/data/catalogue.json', JSON.stringify(catalogue));
console.log(`Assembled ${catalogue.venues.length} venue records. No publication performed.`);
