import test from 'node:test';
import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  activatePlayRelease,
  collectPlayCandidates,
  parsePlayCandidates,
  registerPlayCandidate,
} from '../scripts/deploy/play-release-state.mjs';

const candidate = {
  packageName: 'dev.stef.gaute',
  track: 'alpha',
  versionCode: 1051,
  runtimeVersion: '0ac4c5310e30e8ff161253299ab56c63f72c8b1e',
  buildFingerprint: '80c36f6e4ba8009c610a7c345960b9320d5a4615',
  sourceCommit: '2559314a1a221308c761b263b2ed6f99087696e8',
  bundleSha256: 'a'.repeat(64),
};
const publication = (changes = {}) => ({
  ...candidate,
  verifiedAt: '2026-10-22T09:00:00.000Z',
  releaseLifecycleState: 'RELEASE_LIFECYCLE_STATE_PUBLISHED',
  ...changes,
});
const prefix = (value: unknown) => 'GAUTE_PLAY_CANDIDATES=' + JSON.stringify(value);

test('SSH candidate transport requires one exact record and ignores the action footer', () => {
  const footer = '\n===\nSuccessfully executed commands to all hosts.\n===\n';
  assert.deepEqual(parsePlayCandidates(prefix([candidate]) + footer), [candidate]);
  assert.deepEqual(parsePlayCandidates('SSH connected\r\n' + prefix([candidate]) + '\r\n'), [
    candidate,
  ]);
  for (const output of [
    '',
    footer,
    'echo ' + prefix([candidate]),
    prefix([candidate]) + '\n' + prefix([candidate]),
    'GAUTE_PLAY_CANDIDATES=malformed',
    prefix(candidate),
    prefix([]),
    prefix([{ ...candidate, packageName: 'another.app' }]),
    prefix([{ ...candidate, buildFingerprint: '' }]),
  ])
    assert.throws(() => parsePlayCandidates(output));
});

test('candidate registration is atomic, monotonic and never advertises an upload as available', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'gaute-play-candidates-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const directory = path.join(root, 'candidates');
  const source = path.join(root, 'candidate.json');
  const current = path.join(root, 'play-release.json');
  writeFileSync(current, JSON.stringify(publication()));
  const before = readFileSync(current, 'utf8');
  writeFileSync(source, JSON.stringify(candidate));
  registerPlayCandidate(source, directory);
  assert.deepEqual(collectPlayCandidates(directory), [candidate]);
  writeFileSync(path.join(directory, 'ignored.tmp'), 'incomplete upload');
  mkdirSync(path.join(directory, 'ignored.json'));
  assert.deepEqual(collectPlayCandidates(directory), [candidate]);
  const next = { ...candidate, versionCode: 1052, bundleSha256: 'b'.repeat(64) };
  writeFileSync(source, JSON.stringify(next));
  registerPlayCandidate(source, directory);
  const record = path.join(directory, candidate.runtimeVersion + '.json');
  const registered = readFileSync(record, 'utf8');
  for (const invalid of [
    candidate,
    { ...next, sourceCommit: 'c'.repeat(40) },
    { ...next, runtimeVersion: 'd'.repeat(40) },
    { ...next, packageName: 'another.app' },
    { ...next, track: 'internal' },
    { ...next, buildFingerprint: '' },
    { ...next, sourceCommit: '' },
    { ...next, bundleSha256: '' },
  ]) {
    writeFileSync(source, JSON.stringify(invalid));
    assert.throws(() => registerPlayCandidate(source, directory));
    assert.equal(readFileSync(record, 'utf8'), registered);
    assert.equal(readFileSync(current, 'utf8'), before);
  }
  assert.ok(
    readdirSync(directory).every((name) => !name.endsWith('.tmp') || name === 'ignored.tmp'),
  );
});

test('only fully verified publication records can atomically replace current Play availability', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'gaute-play-activation-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const source = path.join(root, 'verified.json');
  const current = path.join(root, 'play-release.json');
  writeFileSync(current, JSON.stringify(publication()));
  const before = readFileSync(current, 'utf8');
  for (const invalid of [
    { packageName: 'another.app' },
    { track: 'internal' },
    { releaseLifecycleState: 'RELEASE_LIFECYCLE_STATE_IN_REVIEW' },
    { verifiedAt: '' },
    { versionCode: 1050 },
    { versionCode: 1.5 },
    { runtimeVersion: '' },
    { buildFingerprint: '' },
    { sourceCommit: '' },
    { bundleSha256: '' },
    { sourceCommit: 'b'.repeat(40) },
    { verifiedAt: '2026-10-22T08:00:00.000Z' },
  ]) {
    writeFileSync(source, JSON.stringify(publication(invalid)));
    assert.throws(() => activatePlayRelease(source, current));
    assert.equal(readFileSync(current, 'utf8'), before);
    assert.deepEqual(readdirSync(root).sort(), ['play-release.json', 'verified.json']);
  }
  const next = publication({
    versionCode: 1052,
    runtimeVersion: 'b'.repeat(40),
    buildFingerprint: 'b'.repeat(40),
  });
  writeFileSync(source, JSON.stringify(next));
  assert.deepEqual(activatePlayRelease(source, current), next);
  assert.deepEqual(JSON.parse(readFileSync(current, 'utf8')), next);
  const refreshed = { ...next, verifiedAt: '2026-10-22T10:00:00.000Z' };
  writeFileSync(source, JSON.stringify(refreshed));
  activatePlayRelease(source, current);
  assert.deepEqual(JSON.parse(readFileSync(current, 'utf8')), refreshed);
});

test('the deployed helper executes through a symlink and rejects a stale activation under flock', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'gaute-play-state-cli-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const helper = path.join(root, 'current.mjs');
  symlinkSync(path.resolve('scripts/deploy/play-release-state.mjs'), helper);
  const parsed = path.join(root, 'candidates.json');
  const result = spawnSync(process.execPath, [helper, 'parse', parsed], {
    encoding: 'utf8',
    env: { ...process.env, GAUTE_PLAY_CANDIDATES_OUTPUT: prefix([candidate]) + '\nSSH footer' },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(readFileSync(parsed, 'utf8')), [candidate]);
  const current = path.join(root, 'play-release.json');
  const source = path.join(root, 'verified.json');
  const activate = () =>
    spawnSync(
      'flock',
      [
        '--wait',
        '5',
        path.join(root, 'deploy.lock'),
        process.execPath,
        helper,
        'activate',
        source,
        current,
      ],
      { encoding: 'utf8' },
    );
  writeFileSync(current, JSON.stringify(publication()));
  writeFileSync(source, JSON.stringify(publication({ versionCode: 1052 })));
  assert.equal(activate().status, 0);
  const before = readFileSync(current, 'utf8');
  writeFileSync(source, JSON.stringify(publication()));
  const stale = activate();
  assert.notEqual(stale.status, 0);
  assert.match(stale.stderr, /Refusing to rewind/);
  assert.equal(readFileSync(current, 'utf8'), before);
  assert.equal(existsSync(path.join(root, 'gaute.apk')), false);
});
