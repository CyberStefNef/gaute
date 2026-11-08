import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { publishCatalogue, loadMapManifest } from '../server/hosted/catalogue-publisher';
export { publishCatalogue } from '../server/hosted/catalogue-publisher';

function argument(name: string) {
  const index = process.argv.indexOf(name);
  return index < 0 ? undefined : process.argv[index + 1];
}
async function main() {
  const inputFile = argument('--input');
  const storeDir = argument('--store');
  if (!inputFile || !storeDir)
    throw Error(
      'Usage: publish-catalogue --input catalogue.json --store /var/lib/gaute/catalogues [--activate /var/lib/gaute/data-current --convex-env /etc/gaute/convex-deploy.env --convex-cli /opt/gaute/convex-cli/node_modules/.bin/convex] [--maps-manifest URL-or-path] [--retire-cities id,id]',
    );
  const activeLink = argument('--activate');
  const envFile = argument('--convex-env');
  const cli = argument('--convex-cli');
  const mapsManifest = argument('--maps-manifest');
  if (activeLink && (!envFile || !cli))
    throw Error('Activation requires --convex-env and --convex-cli');
  const result = await publishCatalogue({
    inputFile,
    storeDir,
    retireCities: argument('--retire-cities')?.split(','),
    ...(activeLink
      ? {
          activeLink,
          loadMapManifest: () => loadMapManifest(mapsManifest),
          importVenues: async (_venues, file: string) => {
            // Parse literal key=value pairs. Administrative keys can contain
            // shell metacharacters; never source this file or log its values.
            const env = { ...process.env };
            for (const line of readFileSync(envFile!, 'utf8').split(/\r?\n/)) {
              if (!line.trim() || line.trimStart().startsWith('#')) continue;
              const match = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line);
              if (!match) throw Error('Invalid Convex environment file');
              env[match[1]] = match[2];
            }
            execFileSync(cli!, ['import', '--yes', '--replace', '--table', 'venues', file], {
              env,
              cwd: path.dirname(path.dirname(path.dirname(path.resolve(cli!)))),
              stdio: 'inherit',
            });
          },
        }
      : {}),
  });
  console.log(JSON.stringify(result, null, 2));
}
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  void main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : 'Catalogue publication failed');
    process.exitCode = 1;
  });
