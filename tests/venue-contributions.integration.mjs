// Real compiled HTTP API -> Unix publisher -> flock -> official Convex import.
// This suite only accepts an explicitly configured disposable loopback backend.
import assert from 'node:assert/strict';
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
  symlinkSync,
  existsSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { startServer } from '../artifacts/gaute-release/server/hosted/index.mjs';
const cloud = process.env.CONVEX_SELF_HOSTED_URL,
  admin = process.env.CONVEX_SELF_HOSTED_ADMIN_KEY;
assert.ok(cloud && admin, 'Provide an isolated CONVEX_SELF_HOSTED_URL and admin key');
assert.ok(
  ['localhost', '127.0.0.1', '[::1]'].includes(new URL(cloud).hostname),
  'Publication integration must never target production',
);
const root = mkdtempSync(path.join(os.tmpdir(), 'gaute-publication-integration-'));
const active = path.join(root, 'active'),
  versions = path.join(root, 'versions'),
  initial = path.join(versions, 'initial'),
  socket = path.join(root, 'publish.sock');
mkdirSync(initial, { recursive: true });
symlinkSync(initial, active);
const catalogue = JSON.parse(readFileSync('output/synthetic-catalogue.json', 'utf8'));
writeFileSync(path.join(initial, 'catalogue.json'), JSON.stringify(catalogue));
const envFile = path.join(root, 'convex.env');
writeFileSync(envFile, `CONVEX_SELF_HOSTED_URL=${cloud}\nCONVEX_SELF_HOSTED_ADMIN_KEY=${admin}\n`, {
  mode: 0o600,
});
const mapAsset = (name) => ({ path: 'releases/test/' + name, bytes: 1, sha256: 'a'.repeat(64) });
const maps = path.join(root, 'maps.json');
writeFileSync(
  maps,
  JSON.stringify({
    version: 'test',
    createdAt: '2026-01-01',
    resources: mapAsset('resources.zip'),
    overview: mapAsset('overview.pmtiles'),
    cities: Object.fromEntries(catalogue.cities.map((c) => [c.id, mapAsset(c.id + '.pmtiles')])),
    cityBounds: Object.fromEntries(catalogue.cities.map((c) => [c.id, c.bounds])),
  }),
);
let publisher, service;
let publisherErrors = '';
let githubAllowed = true;
const githubToken = 'gho_' + 'g'.repeat(36);
const githubFetch = async (url) =>
  Response.json(
    String(url).endsWith('/user')
      ? { id: 123, login: 'synthetic-writer', type: 'User' }
      : { id: 1424537051, full_name: 'CyberStefNef/gaute', permissions: { push: githubAllowed } },
  );
try {
  const tokenFiles = {};
  for (const role of ['contributor', 'reviewer']) {
    const file = path.join(root, role + '.token');
    execFileSync(
      process.execPath,
      [
        'artifacts/gaute-release/scripts/catalogue-contributors.mjs',
        'issue',
        'Synthetic ' + role,
        role,
        file,
      ],
      { env: { ...process.env, GAUTE_DATA_DIR: root }, stdio: 'pipe' },
    );
    tokenFiles[role] = readFileSync(file, 'utf8').trim();
  }
  publisher = spawn(
    process.execPath,
    ['artifacts/gaute-release/scripts/catalogue-publisher-service.mjs'],
    {
      env: {
        ...process.env,
        GAUTE_CONTRIBUTIONS_SOCKET: socket,
        GAUTE_CONTRIBUTIONS_WORKER: path.resolve(
          'artifacts/gaute-release/scripts/catalogue-contribution-worker.mjs',
        ),
        GAUTE_CATALOGUE_LOCK: path.join(root, 'lock'),
        GAUTE_DATA_DIR: root,
        GAUTE_CATALOGUE_FILE: path.join(active, 'catalogue.json'),
        GAUTE_CATALOGUE_ACTIVE: active,
        GAUTE_CATALOGUE_STORE: versions,
        GAUTE_CATALOGUE_CONVEX_ENV: envFile,
        GAUTE_CATALOGUE_CONVEX_CLI: path.resolve('node_modules/.bin/convex'),
        GAUTE_CATALOGUE_MAPS_MANIFEST: maps,
      },
      stdio: 'pipe',
    },
  );
  publisher.stderr.on('data', (chunk) => {
    publisherErrors += chunk;
  });
  for (let i = 0; !existsSync(socket); i++) {
    assert.ok(i < 200, 'Publisher did not listen');
    await new Promise((r) => setTimeout(r, 50));
  }
  service = await startServer(
    {
      host: '127.0.0.1',
      port: 0,
      dataDir: root,
      webDir: path.resolve('artifacts/gaute-release/web'),
      catalogueFile: path.join(active, 'catalogue.json'),
      androidReleaseFile: path.join(root, 'none'),
      updatesDir: path.join(root, 'none-updates'),
      contributionPublisherSocket: socket,
    },
    { githubFetch },
  );
  const base = 'http://127.0.0.1:' + service.server.address().port;
  const request = (endpoint, role = 'contributor', body) =>
    fetch(base + '/api/catalogue/contributions' + endpoint, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        Authorization: 'Bearer ' + tokenFiles[role],
        'Content-Type': 'application/json',
        'Idempotency-Key': 'publication-integration',
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const input = {
    operation: 'add',
    venue: {
      ...catalogue.venues[0],
      id: 'oslo-publication-integration',
      name: 'Fabricated integration venue',
      address: 'Synthetic address for isolated integration',
    },
    evidence: [
      {
        url: 'https://example.invalid/menu',
        checkedAt: '2026-10-21',
        note: 'Synthetic integration only',
      },
    ],
  };
  let response = await request('/submissions', 'contributor', input);
  assert.equal(response.status, 201, await response.clone().text());
  const submission = await response.json();
  assert.equal(
    (await request('/submissions/' + submission.id + '/publish', 'contributor', {})).status,
    403,
  );
  assert.equal(
    (
      await request('/submissions/' + submission.id + '/review', 'reviewer', {
        decision: 'approve',
        note: 'Synthetic evidence independently checked',
      })
    ).status,
    200,
  );
  response = await request('/submissions/' + submission.id + '/publish', 'reviewer', {});
  assert.equal(response.status, 200, (await response.clone().text()) + ' ' + publisherErrors);
  assert.equal((await response.json()).status, 'published');
  const published = await (
    await fetch(base + '/api/catalogue?full=1&cities=all&supportedCurrencies=NOK,SEK,DKK,EUR,GBP')
  ).json();
  assert.equal(published.venues.length, catalogue.venues.length + 1);
  assert.ok(published.venues.some((v) => v.id === input.venue.id));
  const index = JSON.parse(
    execFileSync(
      'node_modules/.bin/convex',
      ['data', 'venues', '--limit', '10000', '--format', 'json'],
      // Rows carry coordinates; thousands of fixture venues exceed the 1 MB default.
      {
        env: process.env,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        maxBuffer: 64 << 20,
      },
    ),
  );
  assert.ok(
    index.some((v) => v.key === input.venue.id && v.name === input.venue.name),
    'Official CLI updated the actual isolated Convex venue index',
  );
  assert.equal(
    (await request('/submissions/' + submission.id + '/publish', 'reviewer', {})).status,
    200,
  );
  const after = JSON.parse(readFileSync(path.join(active, 'catalogue.json'), 'utf8'));
  assert.equal(after.venues.length, published.venues.length);
  assert.ok(
    !existsSync('artifacts/gaute-release/src/data/catalogue.json'),
    'Application release contains no catalogue seed',
  );
  const githubRequest = (endpoint, body) =>
    fetch(base + '/api/catalogue/contributions' + endpoint, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        Authorization: 'Bearer ' + githubToken,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'github-publication-integration',
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const automatic = {
    ...input,
    venue: {
      ...input.venue,
      id: 'oslo-github-publication-integration',
      name: 'Fabricated GitHub-only venue',
      address: 'Another synthetic integration street',
    },
  };
  const automaticResponse = await githubRequest('/submissions', automatic);
  assert.equal(
    automaticResponse.status,
    201,
    (await automaticResponse.clone().text()) + ' ' + publisherErrors,
  );
  const automaticRow = await automaticResponse.json();
  assert.equal(
    automaticRow.status,
    'published',
    'GitHub writer must need neither a credential invitation nor a manual review',
  );
  const automaticText = readFileSync(path.join(active, 'catalogue.json'), 'utf8');
  assert.equal(JSON.parse(automaticText).venues.length, catalogue.venues.length + 2);
  const replay = await githubRequest('/submissions', automatic);
  assert.equal(replay.status, 201, await replay.clone().text());
  assert.equal((await replay.json()).id, automaticRow.id);
  assert.equal(readFileSync(path.join(active, 'catalogue.json'), 'utf8'), automaticText);
  const updatedIndex = JSON.parse(
    execFileSync(
      'node_modules/.bin/convex',
      ['data', 'venues', '--limit', '10000', '--format', 'json'],
      // Rows carry coordinates; thousands of fixture venues exceed the 1 MB default.
      {
        env: process.env,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        maxBuffer: 64 << 20,
      },
    ),
  );
  assert.ok(updatedIndex.some((v) => v.key === automatic.venue.id));
  githubAllowed = false;
  assert.equal((await githubRequest('/me')).status, 403);
  assert.equal((await githubRequest('/submissions', automatic)).status, 403);
  assert.equal(readFileSync(path.join(active, 'catalogue.json'), 'utf8'), automaticText);
  console.log(
    'Compiled contributor API, automatic GitHub publication, access revocation, real Convex index and idempotent replay passed',
  );
} finally {
  if (service) await service.close();
  if (publisher) {
    publisher.kill('SIGTERM');
    await new Promise((resolve) => {
      publisher.once('exit', resolve);
      setTimeout(resolve, 3000).unref();
    });
  }
  rmSync(root, { recursive: true, force: true });
}
