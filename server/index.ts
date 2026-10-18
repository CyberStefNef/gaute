import http from 'node:http';
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { catalogue, db } from './db';
import { sync } from './sync';
const port = Number(process.env.PORT || 4783);
let syncing = false;
async function refresh() {
  if (syncing) return;
  syncing = true;
  try {
    await sync();
  } catch (e) {
    console.error('Sync failed; retaining saved data', e);
  } finally {
    syncing = false;
  }
}
const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  const url = new URL(req.url || '/', 'http://localhost');
  if (url.pathname === '/api/catalogue') {
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'private, max-age=60');
    return res.end(JSON.stringify(catalogue()));
  }
  if (url.pathname === '/health') {
    res.setHeader('Content-Type', 'application/json');
    return res.end(
      JSON.stringify({
        ok: true,
        syncing,
        venues: (db.prepare('SELECT COUNT(*) AS n FROM venues').get() as { n: number }).n,
      }),
    );
  }
  if (url.pathname === '/updates') {
    res.setHeader('expo-protocol-version', '1');
    res.setHeader('expo-sfv-version', '0');
    res.setHeader('expo-manifest-filters', '');
    res.setHeader('expo-server-defined-headers', '');
    res.setHeader('Cache-Control', 'private, max-age=0');
    const runtime = req.headers['expo-runtime-version'];
    if (
      req.headers['expo-platform'] !== 'android' ||
      typeof runtime !== 'string' ||
      !/^[-a-zA-Z0-9_.]+$/.test(runtime)
    ) {
      res.writeHead(406);
      return res.end('No compatible Android runtime');
    }
    const bucket = path.resolve('updates/runtimes', runtime + '.json');
    const file = existsSync(bucket) ? bucket : path.resolve('updates/current.json');
    if (!existsSync(file)) {
      res.writeHead(204);
      return res.end();
    }
    const update = JSON.parse(readFileSync(file, 'utf8'));
    if (JSON.parse(update.manifest).runtimeVersion !== runtime) {
      res.writeHead(204);
      return res.end();
    }
    res.setHeader('Content-Type', 'application/expo+json');
    res.setHeader(
      'expo-signature',
      `sig="${update.signature}", keyid="main", alg="rsa-v1_5-sha256"`,
    );
    return res.end(update.manifest);
  }
  if (url.pathname.startsWith('/evidence/archive/')) {
    const name = url.pathname.slice('/evidence/archive/'.length);
    if (/^[a-f0-9]{64}\.(png|jpg|jpeg|pdf)$/.test(name)) {
      const file = path.resolve('evidence/archive', name);
      if (existsSync(file)) {
        res.setHeader(
          'Content-Type',
          name.endsWith('.pdf')
            ? 'application/pdf'
            : name.endsWith('.png')
              ? 'image/png'
              : 'image/jpeg',
        );
        res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
        return createReadStream(file).pipe(res);
      }
    }
  }
  if (url.pathname.startsWith('/assets/')) {
    const name = url.pathname.slice('/assets/'.length);
    if (!/^[a-zA-Z0-9_.-]+$/.test(name)) {
      res.writeHead(400);
      return res.end();
    }
    const file = path.resolve('updates/assets', name);
    if (existsSync(file) && statSync(file).isFile()) {
      const ext = path.extname(name);
      res.setHeader(
        'Content-Type',
        ext === '.hbc' || ext === '.js'
          ? 'application/javascript'
          : ext === '.png'
            ? 'image/png'
            : ext === '.ttf'
              ? 'font/ttf'
              : 'application/octet-stream',
      );
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      return createReadStream(file).pipe(res);
    }
  }
  res.writeHead(404);
  res.end('Not found');
});
server.listen(port, '127.0.0.1', () => console.log(`Pils Oslo service listening on ${port}`));
setInterval(() => void refresh(), 6 * 3600000).unref();
const last = (
  db.prepare("SELECT value FROM meta WHERE key='lastSync'").get() as { value: string } | undefined
)?.value;
if (!last || Date.now() - Date.parse(last) > 6 * 3600000) void refresh();
