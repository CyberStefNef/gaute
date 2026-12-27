import { createServer, request as httpRequest } from 'node:http';
import { createHash } from 'node:crypto';
import { getRequestListener } from '@hono/node-server';
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp, type LoadedCatalogue } from './app';
import { hostedCatalogue } from './catalogue';
import { ContributionError } from './catalogue-contributions';
import { containedFile, readContained, staticFile } from './files';
import { PacketCache } from './packet-cache';
import { openCatalogueContributions, openPriceProposals } from './sqlite-files';

const project = fileURLToPath(new URL('../../', import.meta.url));
export type HostedConfig = {
  host: string;
  port: number;
  dataDir: string;
  webDir: string;
  catalogueFile: string;
  androidReleaseFile: string;
  updatesDir: string;
  contributionPublisherSocket?: string;
};
function absolute(value: string | undefined, fallback: string, name: string) {
  const result = value || fallback;
  if (!path.isAbsolute(result)) throw Error(name + ' must be an absolute path');
  return path.normalize(result);
}
export function hostedConfig(env: Record<string, string | undefined> = process.env): HostedConfig {
  const port = Number(env.GAUTE_PORT || 4790);
  if (!Number.isInteger(port) || port < 0 || port > 65535)
    throw Error('GAUTE_PORT must be a valid port');
  const dataDir = absolute(env.GAUTE_DATA_DIR, path.join(project, 'var/hosted'), 'GAUTE_DATA_DIR');
  return {
    host: env.GAUTE_HOST || '127.0.0.1',
    port,
    dataDir,
    webDir: absolute(env.GAUTE_WEB_DIR, path.join(project, 'web-build'), 'GAUTE_WEB_DIR'),
    catalogueFile: absolute(
      env.GAUTE_CATALOGUE_FILE,
      path.join(dataDir, 'catalogue.json'),
      'GAUTE_CATALOGUE_FILE',
    ),
    androidReleaseFile: absolute(
      env.GAUTE_PLAY_RELEASE_FILE,
      path.join(dataDir, 'play-release.json'),
      'GAUTE_PLAY_RELEASE_FILE',
    ),
    updatesDir: absolute(env.GAUTE_UPDATES_DIR, path.join(dataDir, 'updates'), 'GAUTE_UPDATES_DIR'),
    ...(env.GAUTE_CONTRIBUTIONS_SOCKET
      ? {
          contributionPublisherSocket: absolute(
            env.GAUTE_CONTRIBUTIONS_SOCKET,
            '',
            'GAUTE_CONTRIBUTIONS_SOCKET',
          ),
        }
      : {}),
  };
}
type HostedDependencies = { githubFetch?: typeof fetch };
export function createHostedApp(
  config: HostedConfig = hostedConfig(),
  dependencies: HostedDependencies = {},
) {
  let catalogue: (LoadedCatalogue & { stamp: string }) | undefined;
  function loadCatalogue() {
    const stat = statSync(config.catalogueFile, { bigint: true }),
      stamp = [stat.dev, stat.ino, stat.mtimeNs, stat.size].join(':');
    if (catalogue?.stamp !== stamp) {
      const data = hostedCatalogue(JSON.parse(readFileSync(config.catalogueFile, 'utf8')));
      catalogue = {
        stamp,
        data,
        hash: createHash('sha256').update(JSON.stringify(data)).digest('hex'),
        // City-scoped refreshes are the common request; keep their encoded bodies.
        packets: new PacketCache(),
      };
    }
    return catalogue!;
  }
  loadCatalogue();
  let proposals: ReturnType<typeof openPriceProposals> | undefined;
  let contributions: ReturnType<typeof openCatalogueContributions> | undefined;
  const contributionStore = () => (contributions ??= openCatalogueContributions(config.dataDir));
  let template: string | undefined;
  const socketPath = config.contributionPublisherSocket;
  const app = createApp({
    catalogue: loadCatalogue,
    proposals: () => (proposals ??= openPriceProposals(config.dataDir)),
    contributions: contributionStore,
    githubFetch: dependencies.githubFetch,
    ...(socketPath
      ? {
          publish: async (id: string, actorId: string) => {
            await new Promise<void>((resolve, reject) => {
              const request = httpRequest(
                {
                  socketPath,
                  path: '/publish',
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                },
                (response) => {
                  response.resume();
                  response.on('end', () =>
                    response.statusCode === 200
                      ? resolve()
                      : reject(
                          new ContributionError(
                            'Publication did not complete. Check the submission status before retrying.',
                            response.statusCode === 409 ? 409 : 503,
                          ),
                        ),
                  );
                },
              );
              request.on('error', () =>
                reject(
                  new ContributionError(
                    'Catalogue publisher unavailable. Retry the same submission later.',
                    503,
                  ),
                ),
              );
              request.end(JSON.stringify({ id, actorId }));
            });
            return contributionStore().get(contributionStore().authenticateActor(actorId), id);
          },
        }
      : {}),
    template: () => (template ??= readTemplate(config.webDir)),
    playRelease: () => {
      try {
        return readFileSync(config.androidReleaseFile, 'utf8');
      } catch {
        return undefined;
      }
    },
    updateFile: (name) => readContained(config.updatesDir, name),
    updateAsset: (request, name) => {
      const file = containedFile(path.join(config.updatesDir, 'assets'), '/' + name);
      return file ? staticFile(request, file, true) : undefined;
    },
    webFile: (request, pathname, immutable) => {
      const file = containedFile(config.webDir, pathname);
      return file ? staticFile(request, file, immutable) : undefined;
    },
  });
  return {
    config,
    fetch: app.fetch,
    close: () => {
      proposals?.close();
      contributions?.close();
    },
  };
}
function readTemplate(webDir: string) {
  try {
    return readFileSync(path.join(webDir, '.app-template.html'), 'utf8');
  } catch {
    return readFileSync(path.join(webDir, 'index.html'), 'utf8');
  }
}
export async function startServer(
  config: HostedConfig = hostedConfig(),
  dependencies: HostedDependencies = {},
) {
  const app = createHostedApp(config, dependencies),
    server = createServer(getRequestListener(app.fetch, { overrideGlobalObjects: false }));
  server.requestTimeout = 30000;
  server.headersTimeout = 15000;
  server.keepAliveTimeout = 5000;
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(config.port, config.host, () => {
        server.off('error', reject);
        resolve();
      });
    });
  } catch (error) {
    app.close();
    throw error;
  }
  const close = async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
    app.close();
  };
  return { app, server, close };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  void startServer()
    .then(({ server, close }) => {
      const address = server.address();
      console.log(
        'Gaute service listening on ' +
          (typeof address === 'object' && address ? address.port : 'configured port'),
      );
      let stopping = false;
      for (const signal of ['SIGTERM', 'SIGINT'] as const)
        process.once(signal, () => {
          if (stopping) return;
          stopping = true;
          void close().catch(() => {
            process.exitCode = 1;
          });
        });
    })
    .catch(() => {
      console.error('Gaute service failed to start; check deployment configuration.');
      process.exitCode = 1;
    });
}
