import { mkdirSync } from 'node:fs';
import { writeFileAtomic } from './deploy/atomic-file.mjs';
import { syntheticCatalogue } from '../tests/fixtures/catalogue';

// Local development/integration only. Production builds never invoke this.
mkdirSync('output', { recursive: true });
writeFileAtomic('output/synthetic-catalogue.json', JSON.stringify(syntheticCatalogue));
console.log(`Prepared ${syntheticCatalogue.venues.length} synthetic venues for local use only.`);
