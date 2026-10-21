import { writeFileSync, renameSync } from 'node:fs';
import { bundledCatalogue } from '../src/lib/catalogue';

// The reviewed city JSON files are the source of truth. Generate the API export
// without rewriting those inputs or consulting an older database snapshot.
const catalogue = structuredClone(bundledCatalogue);
const dates = [
  Date.parse(catalogue.fetchedAt),
  ...catalogue.venues.flatMap((venue) => [
    ...venue.offers.map((offer) => Date.parse(offer.checkedAt)),
    ...(venue.unsizedPrices || []).map((price) => Date.parse(price.checkedAt)),
    Date.parse(venue.openingHours?.checkedAt || ''),
    ...(venue.notices || []).map((notice) => Date.parse(notice.checkedAt)),
    Date.parse(venue.locationCheckedAt || ''),
    Date.parse(venue.googleMapsCheckedAt || ''),
    Date.parse(venue.availability?.checkedAt || ''),
    Date.parse(venue.access?.checkedAt || ''),
    Date.parse(venue.beerService?.checkedAt || ''),
    Date.parse(venue.venueClassification?.checkedAt || ''),
    ...(venue.alcoholLicences || []).map((licence) => Date.parse(licence.checkedAt)),
    ...(venue.municipalAlcoholEvidence || []).map((record) => Date.parse(record.checkedAt)),
    ...(venue.swedishAlcoholLicences || []).map((licence) => Date.parse(licence.checkedAt)),
    ...(venue.swedishAlcoholReview ? [Date.parse(venue.swedishAlcoholReview.checkedAt)] : []),
  ]),
].filter(Number.isFinite);
if (dates.length) catalogue.fetchedAt = new Date(Math.max(...dates)).toISOString();
writeFileSync('src/data/catalogue.json.tmp', JSON.stringify(catalogue));
renameSync('src/data/catalogue.json.tmp', 'src/data/catalogue.json');
console.log(`Assembled ${catalogue.venues.length} venue records. No publication performed.`);
