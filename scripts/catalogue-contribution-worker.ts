import { readFileSync, realpathSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { publishSubmission } from '../server/hosted/contribution-publication';
import { openCatalogueContributions } from '../server/hosted/sqlite-files';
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
  const store = openCatalogueContributions(options.dataDir);
  try {
    return await publishSubmission({
      store,
      id: options.id,
      actorId: options.actorId,
      active() {
        const activeFile = path.join(options.activeLink, 'catalogue.json');
        // Never read a build seed or a stale caller-supplied catalogue here.
        if (realpathSync(activeFile) !== realpathSync(options.catalogueFile))
          throw Error('Publication must use the active catalogue.');
        return hostedCatalogue(JSON.parse(readFileSync(activeFile, 'utf8')));
      },
      async activate(next) {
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
        } finally {
          rmSync(inputFile, { force: true });
        }
      },
    });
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
