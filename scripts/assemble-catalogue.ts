import { readFileSync } from 'node:fs';
import { writeCatalogueFiles } from '../server/catalogue-files';
import type { Catalogue } from '../src/lib/domain';

// Assemble from the reviewed city seed; the API export is generated output and
// may still contain an older archive after a separate data refresh.
const current = JSON.parse(readFileSync('src/data/oslo.json', 'utf8')) as Catalogue;
const catalogue = writeCatalogueFiles(current);
console.log(
  `Assembled ${catalogue.venues.length} venue records from the city sources. No publication or deployment performed.`,
);
