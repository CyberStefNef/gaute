// Operator tool: replaces the whole live catalogue on Cloudflare, for new cities
// and recovery. Contributors change single venues with `npm run venues`.
// Needs a wrangler sign-in, and CONVEX_DEPLOY_KEY to refresh the venue index.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { venueIndexWithRedirects } from '../src/lib/venue-id';
import { hostedCatalogue } from '../server/hosted/catalogue';
import { assertCitiesRetained, assertMapCoverage } from '../server/hosted/catalogue-activation';
import { fileBucket } from './deploy/cloudflare.mjs';

const POINTER = 'catalogue/current.json';
const key = (hash: string) => `catalogue/${hash}.json`;
type VenueRows = ReturnType<typeof venueIndexWithRedirects>;

function importVenues(venues: VenueRows) {
  const directory = mkdtempSync(path.join(tmpdir(), 'gaute-venues-'));
  try {
    const file = path.join(directory, 'venues.json');
    writeFileSync(file, JSON.stringify(venues));
    execFileSync('npx', ['convex', 'import', '--yes', '--replace', '--table', 'venues', file], {
      stdio: 'inherit',
    });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
export function publishLiveCatalogue(options: {
  input: string;
  activate?: boolean;
  retireCities?: string[];
  files?: Pick<ReturnType<typeof fileBucket>, 'get' | 'put'>;
  importIndex?: (venues: VenueRows) => void;
}) {
  const { files = fileBucket(), importIndex = importVenues } = options;
  const next = hostedCatalogue(JSON.parse(options.input));
  const text = JSON.stringify(next);
  const hash = createHash('sha256').update(text).digest('hex');
  // The stored file, never an HTTP answer: those omit cities by currency.
  const pointer = files.get(POINTER);
  const stored = pointer === null ? null : files.get(key(JSON.parse(pointer).hash));
  if (pointer !== null && stored === null) throw Error('The active catalogue is missing');
  const active = stored === null ? null : hostedCatalogue(JSON.parse(stored));
  if (active) assertCitiesRetained(active, next, options.retireCities);
  if (options.activate) {
    assertMapCoverage(next, JSON.parse(files.get('maps/manifest.json') ?? 'null'));
    files.put(key(hash), text);
    try {
      importIndex(venueIndexWithRedirects(next.venues));
      files.put(POINTER, JSON.stringify({ hash }));
    } catch (error) {
      // Two stores cannot change atomically. Return the index to the catalogue
      // that is still active.
      if (active) importIndex(venueIndexWithRedirects(active.venues));
      throw error;
    }
  }
  return {
    hash,
    activated: !!options.activate,
    venues: next.venues.length,
    cities: next.cities!.map((city) => ({
      id: city.id,
      venues: next.venues.filter((venue) => venue.city === city.id).length,
    })),
  };
}

function argument(name: string) {
  const index = process.argv.indexOf(name);
  return index < 0 ? undefined : process.argv[index + 1];
}
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const input = argument('--input');
  const output = argument('--download');
  if (output) {
    const files = fileBucket();
    const { hash } = JSON.parse(files.get(POINTER) ?? 'null');
    writeFileSync(output, files.get(key(hash))!, { flag: 'wx' });
    console.log('Saved the active catalogue to ' + output);
  } else if (input)
    console.log(
      JSON.stringify(
        publishLiveCatalogue({
          input: readFileSync(input, 'utf8'),
          activate: process.argv.includes('--activate'),
          retireCities: argument('--retire-cities')?.split(','),
        }),
        null,
        2,
      ),
    );
  else
    throw Error(
      'Use --download new-file.json, or --input catalogue.json [--activate] [--retire-cities id,id]',
    );
}
