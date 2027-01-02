import { venueIndexWithRedirects } from '../../src/lib/venue-id';
import { createHash, randomUUID } from 'node:crypto';
import {
  existsSync,
  chmodSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { hostedCatalogue } from './catalogue';
import type { Catalogue } from '../../src/lib/domain';
import { MAP_MANIFEST_URL } from '../../src/lib/map-download-schema';
import { assertCitiesRetained, assertMapCoverage } from './catalogue-activation';
type VenueIndex = { key: string; name: string }[];
export async function loadMapManifest(source = MAP_MANIFEST_URL): Promise<unknown> {
  if (!/^https?:\/\//.test(source)) return JSON.parse(readFileSync(source, 'utf8'));
  const response = await fetch(source, {
    cache: 'no-store',
    headers: { 'Cache-Control': 'no-cache' },
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw Error('Could not verify published map coverage: HTTP ' + response.status);
  return response.json();
}
export async function publishCatalogue(options: {
  inputFile: string;
  storeDir: string;
  activeLink?: string;
  venueIdRedirects?: Readonly<Record<string, string>>;
  retireCities?: string[];
  importVenues?: (venues: VenueIndex, file: string) => Promise<void>;
  loadMapManifest?: () => Promise<unknown>;
}) {
  const data = hostedCatalogue(JSON.parse(readFileSync(options.inputFile, 'utf8')));
  const text = JSON.stringify(data);
  const sha256 = createHash('sha256').update(text).digest('hex');
  const directory = path.resolve(options.storeDir, 'catalogue-' + sha256);
  const venues = venueIndexWithRedirects(data.venues, options.venueIdRedirects);
  const indexText = JSON.stringify(venues);
  let previousCatalogue: Catalogue | undefined;
  const indexFile = path.join(
    directory,
    `venues-${createHash('sha256').update(indexText).digest('hex')}.json`,
  );
  if (options.activeLink && !options.importVenues)
    throw Error('Activating a catalogue requires refreshing the Convex venue index');
  if (options.activeLink) {
    let hasActiveCatalogue = false;
    try {
      if (!lstatSync(options.activeLink).isSymbolicLink())
        throw Error('Active catalogue path must be a symlink');
      hasActiveCatalogue = true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    if (hasActiveCatalogue) {
      // Read the authoritative file, never a currency-filtered HTTP response.
      // Only an absent link is initial provisioning; a dangling link or invalid
      // catalogue must fail before importing anything. Reuse legacy validation.
      const active = hostedCatalogue(
        JSON.parse(readFileSync(path.join(options.activeLink, 'catalogue.json'), 'utf8')),
      );
      previousCatalogue = active;
      assertCitiesRetained(active, data, options.retireCities);
    }
  }
  mkdirSync(options.storeDir, { recursive: true });
  if (!existsSync(directory)) {
    const staging = path.join(options.storeDir, '.catalogue-' + randomUUID());
    mkdirSync(staging);
    try {
      writeFileSync(path.join(staging, 'catalogue.json'), text, { flag: 'wx' });
      writeFileSync(path.join(staging, 'venues.json'), JSON.stringify(venues), { flag: 'wx' });
      // The privileged publisher uses a private umask for credentials/drafts.
      // Public catalogue files must still be readable by the Hono service user.
      chmodSync(staging, 0o755);
      chmodSync(path.join(staging, 'catalogue.json'), 0o644);
      chmodSync(path.join(staging, 'venues.json'), 0o644);
      renameSync(staging, directory);
    } finally {
      rmSync(staging, { recursive: true, force: true });
    }
  } else if (readFileSync(path.join(directory, 'catalogue.json'), 'utf8') !== text) {
    throw Error('Existing immutable catalogue does not match its content hash');
  }
  // Reviewed ID corrections can change while the public catalogue bytes remain
  // identical. Never import an earlier staged index merely because its catalogue
  // hash matches. Each derived index is immutable and independently addressed.
  if (!existsSync(indexFile)) {
    writeFileSync(indexFile, indexText, { flag: 'wx' });
    chmodSync(indexFile, 0o644);
  } else if (readFileSync(indexFile, 'utf8') !== indexText)
    throw Error('Existing immutable venue index does not match its content hash');
  if (options.activeLink) {
    assertMapCoverage(data, await (options.loadMapManifest || loadMapManifest)());
    const pending = options.activeLink + '.pending-' + randomUUID();
    try {
      await options.importVenues!(venues, indexFile);
      symlinkSync(directory, pending);
      renameSync(pending, options.activeLink);
    } catch (error) {
      // Index import and file activation span two stores. Restore the previous
      // index if either step fails; never advertise an atomic cross-store write.
      if (previousCatalogue) {
        const previousIndex = venueIndexWithRedirects(
          previousCatalogue.venues,
          options.venueIdRedirects,
        );
        const recoveryFile = path.join(
          options.storeDir,
          'recovery-index-' + randomUUID() + '.json',
        );
        try {
          writeFileSync(recoveryFile, JSON.stringify(previousIndex), { mode: 0o600, flag: 'wx' });
          await options.importVenues!(previousIndex, recoveryFile);
        } finally {
          rmSync(recoveryFile, { force: true });
        }
      }
      throw error;
    } finally {
      rmSync(pending, { force: true });
    }
  }
  return {
    directory,
    sha256,
    activated: !!options.activeLink,
    cities: data.cities!.map((city) => ({
      id: city.id,
      venues: data.venues.filter((venue) => venue.city === city.id).length,
    })),
    venues: data.venues.length,
  };
}
