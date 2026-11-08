import { readFileSync, realpathSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import {
  CatalogueContributions,
  ContributionError,
  applySubmission,
  revision,
} from '../server/hosted/catalogue-contributions';
import { hostedCatalogue } from '../server/hosted/catalogue';
import { publishCatalogue } from '../server/hosted/catalogue-publisher';
import { writeFileAtomic } from './deploy/atomic-file.mjs';
import { venueIndexWithRedirects } from '../src/lib/venue-id';

// Caller holds /var/lib/gaute/deploy.lock across this entire function. The same
// lock is used by full catalogue publishers and code deployments.
export async function publishContribution(options: {
  dataDir: string;
  id: string;
  actorId: string;
  catalogueFile: string;
  storeDir: string;
  activeLink: string;
  importVenues: (venues: ReturnType<typeof venueIndexWithRedirects>, file: string) => Promise<void>;
  loadMapManifest?: () => Promise<unknown>;
}) {
  const store = new CatalogueContributions(options.dataDir);
  try {
    const actor = store.db
      .prepare(
        'SELECT id,name,role FROM contributors WHERE id=? AND revoked_at IS NULL AND expires_at>?',
      )
      .get(options.actorId, Date.now()) as any;
    if (!actor) throw new ContributionError('Reviewer credential expired or revoked.', 401);
    store.publisher(actor);
    const row = store.get(actor, options.id);
    if (row.status === 'published') return row;
    if (!['approved', 'publishing'].includes(String(row.status)))
      throw new ContributionError('Only approved submissions can be published.', 409);
    const activeFile = path.join(options.activeLink, 'catalogue.json');
    // Never read a build seed or a stale caller-supplied catalogue here.
    if (realpathSync(activeFile) !== realpathSync(options.catalogueFile))
      throw Error('Publication must use the active catalogue.');
    const current = hostedCatalogue(JSON.parse(readFileSync(activeFile, 'utf8')));
    const existing = current.venues.find((v) => v.id === row.payload.venue.id);
    if (
      row.status === 'publishing' &&
      existing &&
      revision(existing) === revision(row.payload.venue)
    ) {
      // Catalogue activation succeeded but its response/SQLite receipt was lost.
      return store.recordPublished(actor, options.id, true);
    }
    let next;
    try {
      next = applySubmission(current, row.payload);
    } catch (error) {
      if (error instanceof ContributionError && error.status === 409) {
        store.db
          .prepare("UPDATE contributions SET status='conflict',last_error=? WHERE id=?")
          .run(error.message, options.id);
        store.audit(actor.id, 'publication-conflict', options.id);
      }
      throw error;
    }
    store.db
      .prepare("UPDATE contributions SET status='publishing',last_error=NULL WHERE id=?")
      .run(options.id);
    const inputFile = path.join(options.dataDir, `contribution-${options.id}.json`);
    writeFileAtomic(inputFile, JSON.stringify(next), { mode: 0o600 });
    try {
      await publishCatalogue({
        inputFile,
        storeDir: options.storeDir,
        activeLink: options.activeLink,
        importVenues: options.importVenues,
        loadMapManifest: options.loadMapManifest,
      });
    } catch (error) {
      store.db
        .prepare('UPDATE contributions SET last_error=? WHERE id=?')
        .run('Publication failed; retry with the same submission ID.', options.id);
      // Keep 'publishing': rerun checks the actual active venue before retrying.
      throw error;
    } finally {
      rmSync(inputFile, { force: true });
    }
    return store.recordPublished(actor, options.id);
  } finally {
    store.close();
  }
}
function argument(name: string) {
  const i = process.argv.indexOf(name);
  if (i < 0 || !process.argv[i + 1]) throw Error(`Missing ${name}`);
  return process.argv[i + 1];
}
async function main() {
  const env = { ...process.env };
  for (const line of readFileSync(argument('--convex-env'), 'utf8').split(/\r?\n/)) {
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    const match = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line);
    if (!match) throw Error('Invalid protected publication environment');
    env[match[1]] = match[2];
  }
  const cli = argument('--convex-cli');
  const mapsIndex = process.argv.indexOf('--maps-manifest');
  const mapsFile = mapsIndex < 0 ? undefined : process.argv[mapsIndex + 1];
  const result = await publishContribution({
    dataDir: argument('--data-dir'),
    id: argument('--id'),
    actorId: argument('--actor'),
    catalogueFile: argument('--catalogue'),
    storeDir: argument('--store'),
    activeLink: argument('--active'),
    ...(mapsFile
      ? { loadMapManifest: async () => JSON.parse(readFileSync(mapsFile, 'utf8')) }
      : {}),
    importVenues: async (_venues, file) => {
      execFileSync(cli, ['import', '--yes', '--replace', '--table', 'venues', file], {
        env,
        cwd: path.dirname(path.dirname(path.dirname(path.resolve(cli)))),
        stdio: 'pipe',
      });
    },
  });
  console.log(JSON.stringify({ id: result.id, status: result.status }));
}
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  void main().catch((error) => {
    const detail =
      error && ('stdout' in error || 'stderr' in error)
        ? `Importer exited (${error.code ?? 'unknown status'})`
        : String(error?.message ?? 'Unknown error');
    console.error('Catalogue publication failed: ' + detail);
    process.exitCode = 1;
  });
