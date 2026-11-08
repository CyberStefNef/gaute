import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { writeFileAtomic } from './deploy/atomic-file.mjs';
import { matchPlace, type PlaceCandidate } from '../src/lib/google-place-match';

// Usage: GOOGLE_PLACES_KEY_FILE=path node --import tsx scripts/lookup-google-places.ts
//   --input /path/outside/checkout/catalogue.json [--limit N] [--city id] [--apply]
// Answers are cached in ignored data/, so a rerun never pays for the same venue twice.
type Row = {
  id: string;
  name: string;
  address: string;
  latitude: number | null;
  longitude: number | null;
  googlePlaceId?: string;
  googleMapsUrl?: string;
};

const CACHE = 'data/google-place-lookups.json';
const option = (name: string) => {
  const index = process.argv.indexOf('--' + name);
  return index < 0 ? undefined : process.argv[index + 1];
};
const limit = Number(option('limit') ?? Infinity);
const onlyCity = option('city');
const apply = process.argv.includes('--apply');
const rows = (data: Row[] | { venues: Row[] }) => (Array.isArray(data) ? data : data.venues);
const cache: Record<string, PlaceCandidate[]> = existsSync(CACHE)
  ? JSON.parse(readFileSync(CACHE, 'utf8'))
  : {};
const key = apply ? '' : readFileSync(process.env.GOOGLE_PLACES_KEY_FILE ?? '', 'utf8').trim();

async function search(city: string, venue: Row): Promise<PlaceCandidate[]> {
  for (let attempt = 0; ; attempt++) {
    const response = await fetch('https://places.googleapis.com/v1/places:searchText', {
      method: 'POST',
      signal: AbortSignal.timeout(15000),
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': key,
        'X-Goog-FieldMask': 'places.id,places.displayName,places.location',
      },
      body: JSON.stringify({
        textQuery: `${venue.name}, ${venue.address}, ${city}`,
        pageSize: 5,
        locationBias: {
          circle: {
            center: { latitude: venue.latitude, longitude: venue.longitude },
            radius: 300,
          },
        },
      }),
    });
    if (response.status === 429 || response.status >= 500) {
      if (attempt === 4) throw Error('Places API kept failing: ' + response.status);
      await new Promise((resolve) => setTimeout(resolve, 2000 * 2 ** attempt));
      continue;
    }
    if (!response.ok) throw Error('Places API rejected the request: ' + response.status);
    const { places = [] } = (await response.json()) as {
      places?: {
        id: string;
        displayName?: { text?: string };
        location?: { latitude: number; longitude: number };
      }[];
    };
    return places.flatMap((place) =>
      place.location
        ? [{ id: place.id, name: place.displayName?.text ?? '', ...place.location }]
        : [],
    );
  }
}

mkdirSync('data', { recursive: true });
let looked = 0,
  matched = 0,
  unmatched = 0;
const samples: string[] = [];
const inputFile = option('input');
if (!inputFile)
  throw Error(
    'Supply --input to an explicit external research catalogue; tracked venue catalogues are no longer supported.',
  );
for (const city of [onlyCity ?? '']) {
  const file = inputFile,
    raw = readFileSync(file, 'utf8'),
    data = JSON.parse(raw) as Row[] | { venues: Row[] };
  for (const venue of rows(data)) {
    if (venue.googlePlaceId || venue.googleMapsUrl) continue;
    if (onlyCity && !venue.id.startsWith(onlyCity + '-')) continue;
    if (venue.latitude === null || venue.longitude === null) continue;
    if (!apply && !cache[venue.id]) {
      if (looked >= limit) continue;
      looked++;
      cache[venue.id] = await search(city, venue);
      if (looked % 25 === 0) writeFileAtomic(CACHE, JSON.stringify(cache), { mode: 0o600 });
    }
    if (!cache[venue.id]) continue;
    const target = { ...venue, latitude: venue.latitude, longitude: venue.longitude };
    const match = matchPlace(target, cache[venue.id]);
    if (match) {
      matched++;
      if (apply) venue.googlePlaceId = match.id;
    } else unmatched++;
    if (samples.length < 60)
      samples.push(`${match ? 'YES' : 'NO '} ${venue.name} -> ${cache[venue.id][0]?.name ?? '-'}`);
  }
  if (apply)
    writeFileAtomic(
      file,
      (raw.startsWith('[\n') ? JSON.stringify(data, null, 2) : JSON.stringify(data)) +
        (raw.endsWith('\n') ? '\n' : ''),
    );
}
if (!apply) writeFileAtomic(CACHE, JSON.stringify(cache), { mode: 0o600 });
console.log(samples.join('\n'));
console.log(JSON.stringify({ requests: looked, matched, unmatched, applied: apply }));
