import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  inspectPlayRelease,
  inspectPlayReleaseCandidates,
  verifiedPlayRelease,
  writePlayRelease,
} from '../scripts/sync-play-release.mjs';

const candidate = {
  packageName: 'dev.stef.gaute',
  track: 'alpha',
  versionCode: 1051,
  runtimeVersion: '0ac4c5310e30e8ff161253299ab56c63f72c8b1e',
  buildFingerprint: '80c36f6e4ba8009c610a7c345960b9320d5a4615',
  sourceCommit: '2559314a1a221308c761b263b2ed6f99087696e8',
  bundleSha256: 'a'.repeat(64),
};
const proof = () => ({
  releases: {
    releases: [
      {
        track: 'alpha',
        releaseLifecycleState: 'RELEASE_LIFECYCLE_STATE_PUBLISHED',
        activeArtifacts: [{ versionCode: 1051 }],
      },
    ],
  },
  track: { track: 'alpha', releases: [{ status: 'completed', versionCodes: ['1051'] }] },
  bundles: { bundles: [{ versionCode: 1051, sha256: candidate.bundleSha256 }] },
});

test('Play metadata requires actual published availability and the known bundle identity', () => {
  const record = verifiedPlayRelease(candidate, proof(), '2026-10-22T09:00:00.000Z');
  assert.equal(record.versionCode, 1051);
  assert.equal(record.runtimeVersion, candidate.runtimeVersion);
  assert.equal(record.buildFingerprint, candidate.buildFingerprint);
  assert.equal(record.sourceCommit, candidate.sourceCommit);
  assert.equal(record.releaseLifecycleState, 'RELEASE_LIFECYCLE_STATE_PUBLISHED');
  for (const state of [
    'RELEASE_LIFECYCLE_STATE_IN_REVIEW',
    'RELEASE_LIFECYCLE_STATE_APPROVED_NOT_PUBLISHED',
    'RELEASE_LIFECYCLE_STATE_DRAFT',
  ]) {
    const p = proof();
    p.releases.releases[0].releaseLifecycleState = state;
    assert.throws(() => verifiedPlayRelease(candidate, p), /not the newest published/);
  }
  const wrongBundle = proof();
  wrongBundle.bundles.bundles[0].sha256 = 'b'.repeat(64);
  assert.throws(() => verifiedPlayRelease(candidate, wrongBundle), /SHA-256/);
  const draft = proof();
  draft.track.releases[0].status = 'draft';
  assert.throws(() => verifiedPlayRelease(candidate, draft), /not completed/);
  const newer = proof();
  newer.releases.releases[0].activeArtifacts.push({ versionCode: 1052 });
  assert.throws(() => verifiedPlayRelease(candidate, newer), /not the newest published/);
  assert.throws(
    () => verifiedPlayRelease({ ...candidate, packageName: 'dev.stef.gautesbeercorner' }, proof()),
    /Invalid known/,
  );
  assert.throws(
    () => verifiedPlayRelease({ ...candidate, runtimeVersion: 'gaute-native-5' }, proof()),
    /Invalid known/,
  );
  assert.throws(
    () => verifiedPlayRelease({ ...candidate, sourceCommit: '' }, proof()),
    /Invalid known/,
  );
  assert.throws(
    () => verifiedPlayRelease({ ...candidate, buildFingerprint: '' }, proof()),
    /Invalid known/,
  );
});

test('Play inspection always deletes its query edit and never uploads or commits', async () => {
  for (const fail of [false, true]) {
    const calls: string[] = [],
      p = proof();
    const request = async (endpoint: string, method = 'GET') => {
      calls.push(method + ' ' + endpoint);
      if (endpoint === 'edits') return { id: 'query-123' };
      if (method === 'DELETE') return null;
      if (endpoint.endsWith('/bundles')) {
        if (fail) throw Error('Network failure');
        return p.bundles;
      }
      if (endpoint === 'tracks/alpha/releases') return p.releases;
      return p.track;
    };
    if (fail) await assert.rejects(inspectPlayRelease(candidate, request), /Network failure/);
    else assert.equal((await inspectPlayRelease(candidate, request)).versionCode, 1051);
    assert.ok(calls.includes('DELETE edits/query-123'));
    assert.ok(calls.every((call) => !call.includes('commit') && !call.includes('upload')));
    if (!fail) assert.equal(calls.at(-1), 'GET tracks/alpha/releases');
  }
});

test('atomic metadata replacement rejects unverified state and accidental rewind', (t) => {
  const directory = mkdtempSync(path.join(tmpdir(), 'gaute-play-release-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const destination = path.join(directory, 'play-release.json');
  const release = verifiedPlayRelease(candidate, proof());
  writePlayRelease(destination, release);
  const before = readFileSync(destination, 'utf8');
  assert.throws(
    () =>
      writePlayRelease(destination, {
        ...release,
        releaseLifecycleState: 'RELEASE_LIFECYCLE_STATE_IN_REVIEW',
      }),
    /Unverified/,
  );
  assert.throws(() => writePlayRelease(destination, { ...release, versionCode: 1050 }), /rewind/);
  assert.equal(readFileSync(destination, 'utf8'), before);
  assert.deepEqual(readdirSync(directory), ['play-release.json']);
});

test('candidate-list refresh ignores review uploads and refuses an unknown published binary', async () => {
  const pending = {
    ...candidate,
    versionCode: 1072,
    runtimeVersion: 'b'.repeat(40),
    buildFingerprint: 'b'.repeat(40),
    bundleSha256: 'c'.repeat(64),
  };
  const p = proof();
  p.releases.releases.push({
    track: 'alpha',
    releaseLifecycleState: 'RELEASE_LIFECYCLE_STATE_IN_REVIEW',
    activeArtifacts: [{ versionCode: 1072 }],
  });
  const request = async (endpoint: string, method = 'GET') => {
    if (endpoint === 'edits') return { id: 'list-query' };
    if (method === 'DELETE') return null;
    if (endpoint.endsWith('/bundles')) return p.bundles;
    if (endpoint === 'tracks/alpha/releases') return p.releases;
    return p.track;
  };
  assert.equal(
    (await inspectPlayReleaseCandidates([pending, candidate], request)).versionCode,
    1051,
  );
  p.releases.releases[1].releaseLifecycleState = 'RELEASE_LIFECYCLE_STATE_PUBLISHED';
  await assert.rejects(
    inspectPlayReleaseCandidates([candidate], request),
    /no known native candidate/,
  );
  await assert.rejects(
    inspectPlayReleaseCandidates(
      [candidate, { ...candidate, runtimeVersion: 'd'.repeat(40) }],
      request,
    ),
    /Ambiguous/,
  );
  await assert.rejects(inspectPlayReleaseCandidates([], request), /nonempty array/);
});

test('CLI credential errors never print secret input', (t) => {
  const directory = mkdtempSync(path.join(tmpdir(), 'gaute-play-credential-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const known = path.join(directory, 'candidate.json');
  writeFileSync(known, JSON.stringify(candidate));
  const secret = 'PRIVATE_TEST_SENTINEL_NOT_JSON';
  const result = spawnSync(
    process.execPath,
    [
      path.resolve('scripts/sync-play-release.mjs'),
      '--candidate',
      known,
      '--output',
      path.join(directory, 'release.json'),
    ],
    {
      encoding: 'utf8',
      env: { ...process.env, PLAY_SERVICE_ACCOUNT_JSON: secret },
    },
  );
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Cannot read the Play publisher credential/);
  assert.equal((result.stderr + result.stdout).includes(secret), false);
  assert.deepEqual(readdirSync(directory), ['candidate.json']);
});
