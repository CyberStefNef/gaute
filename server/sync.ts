import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { db, catalogue } from './db';
import { syncMenus } from './menus';
import { writeCatalogueFiles } from './catalogue-files';

export async function fetchPage(url: string) {
  const response = await fetch(url, {
    headers: { 'User-Agent': 'GauteVenueReview/1.0' },
    signal: AbortSignal.timeout(25000),
  });
  if (!response.ok) throw new Error(`${response.status}: ${url}`);
  const text = await response.text();
  db.prepare('INSERT OR REPLACE INTO fetches VALUES(?,?,?,?)').run(
    url,
    new Date().toISOString(),
    createHash('sha256').update(text).digest('hex'),
    response.status,
  );
  return text;
}

// Refresh only supported first-party checks. Historical imported observations
// remain explicitly unverified until an independent venue review replaces them.
export async function sync(force = false) {
  if (force) console.log('Refreshing supported independent venue menu checks');
  await syncMenus(fetchPage);
  db.prepare("INSERT OR REPLACE INTO meta VALUES('lastIndependentMenuCheck',?)").run(
    new Date().toISOString(),
  );
  const result = writeCatalogueFiles(catalogue());
  console.log(
    JSON.stringify({
      scope: 'supported-independent-menu-checks',
      venues: result.venues.length,
      offers: result.venues.reduce((sum, venue) => sum + venue.offers.length, 0),
    }),
  );
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  sync(process.argv.includes('--force')).catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
