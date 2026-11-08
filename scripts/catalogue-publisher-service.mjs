// Root-owned systemd service, reachable only through a mode-0660 Unix socket.
// The public Hono process never receives the protected Convex CLI credential.
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, unlinkSync } from 'node:fs';
const socket =
  process.env.GAUTE_CONTRIBUTIONS_SOCKET || '/run/gaute-catalogue-publisher/publish.sock';
if (existsSync(socket)) {
  if (!lstatSync(socket).isSocket()) throw Error('Publisher socket path is not a socket');
  unlinkSync(socket);
}
let running = false;
const server = createServer((request, response) => {
  const send = (status, value) => {
    response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    response.end(JSON.stringify(value));
  };
  if (request.method !== 'POST' || request.url !== '/publish') {
    send(404, { error: 'Not found' });
    return;
  }
  let body = '',
    oversized = false;
  request.on('data', (chunk) => {
    if (oversized) return;
    body += chunk;
    if (Buffer.byteLength(body) > 4096 && !oversized) {
      oversized = true;
      send(413, { error: 'Request too large' });
      request.resume();
    }
  });
  request.on('end', () => {
    if (oversized) return;
    let input;
    try {
      input = JSON.parse(body);
    } catch {
      send(400, { error: 'Invalid JSON' });
      return;
    }
    const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
    if (
      !input ||
      !uuid.test(input.id) ||
      !uuid.test(input.actorId) ||
      Object.keys(input).some((key) => !['id', 'actorId'].includes(key))
    ) {
      send(400, { error: 'Invalid submission or reviewer ID' });
      return;
    }
    if (running) {
      send(409, { error: 'A publication is already running' });
      return;
    }
    running = true;
    const args = [
      '--wait',
      '60',
      process.env.GAUTE_CATALOGUE_LOCK || '/var/lib/gaute/deploy.lock',
      process.execPath,
      process.env.GAUTE_CONTRIBUTIONS_WORKER ||
        '/opt/gaute/current/scripts/catalogue-contribution-worker.mjs',
      '--data-dir',
      process.env.GAUTE_DATA_DIR || '/var/lib/gaute/data',
      '--id',
      input.id,
      '--actor',
      input.actorId,
      '--catalogue',
      process.env.GAUTE_CATALOGUE_FILE || '/var/lib/gaute/data-current/catalogue.json',
      '--store',
      process.env.GAUTE_CATALOGUE_STORE || '/var/lib/gaute/catalogues',
      '--active',
      process.env.GAUTE_CATALOGUE_ACTIVE || '/var/lib/gaute/data-current',
      '--convex-env',
      process.env.GAUTE_CATALOGUE_CONVEX_ENV || '/etc/gaute/convex-deploy.env',
      '--convex-cli',
      process.env.GAUTE_CATALOGUE_CONVEX_CLI || '/opt/gaute/convex-cli/node_modules/.bin/convex',
    ];
    if (process.env.GAUTE_CATALOGUE_MAPS_MANIFEST)
      args.push('--maps-manifest', process.env.GAUTE_CATALOGUE_MAPS_MANIFEST);
    // No timeout that could release the parent lock while a surviving importer is
    // still writing. The worker finishes or records a retryable publishing state.
    execFile('flock', args, { maxBuffer: 1024 * 1024 }, (error, _stdout, stderr) => {
      if (error) console.error('Publisher worker failed: ' + String(stderr).slice(0, 4000));
      running = false;
      send(
        error ? 503 : 200,
        error
          ? { error: 'Publication did not complete; inspect submission status' }
          : { published: true },
      );
    });
  });
  request.on('error', () => {});
});
server.requestTimeout = 15000;
server.listen(socket, () => chmodSync(socket, 0o660));

process.on('SIGTERM', () => server.close());
