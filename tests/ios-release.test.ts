import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { RELEASES_FILE, recordBuild, releasedRuntime } from '../scripts/ios-release.mjs';

const runtime = 'a'.repeat(40);
const build = {
  platform: 'IOS',
  status: 'FINISHED',
  appVersion: '0.3.0',
  appBuildVersion: '8',
  runtime: { version: runtime },
};
const lookup = (version: string, bundleId = 'dev.stef.gaute') => ({
  results: [{ bundleId, version }],
});

test('a submission records its version, build number and native runtime', () => {
  const releases = { '0.2.0': { build: '7', runtime: 'b'.repeat(40) } };
  assert.deepEqual(recordBuild(releases, build), {
    ...releases,
    '0.3.0': { build: '8', runtime },
  });
  // A rebuilt submission of the same version replaces the earlier build.
  assert.deepEqual(recordBuild(recordBuild({}, build), { ...build, appBuildVersion: 9 }), {
    '0.3.0': { build: '9', runtime },
  });
  for (const invalid of [
    { ...build, platform: 'ANDROID' },
    { ...build, status: 'ERRORED' },
    { ...build, appVersion: 'next' },
    { ...build, appBuildVersion: undefined },
    { ...build, runtime: {} },
  ])
    assert.throws(() => recordBuild({}, invalid));
});

test('the live App Store version selects its recorded runtime', () => {
  const releases = { '0.2.0': { build: '7', runtime } };
  assert.deepEqual(releasedRuntime(releases, lookup('0.2.0')), { version: '0.2.0', runtime });
  assert.deepEqual(releasedRuntime(releases, lookup('0.1.0')), { version: '0.1.0', runtime: null });
  assert.deepEqual(releasedRuntime(releases, lookup('0.2.0', 'other.app')), {
    version: null,
    runtime: null,
  });
  assert.deepEqual(releasedRuntime(releases, { results: [] }), { version: null, runtime: null });
});

test('every recorded App Store release has a valid build and runtime', () => {
  const releases = JSON.parse(readFileSync(RELEASES_FILE, 'utf8'));
  for (const [version, release] of Object.entries(releases))
    assert.deepEqual(
      releasedRuntime(releases, lookup(version)).runtime,
      (release as { runtime: string }).runtime,
    );
});
