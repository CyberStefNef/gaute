import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  nativeReleaseNeeded,
  nativePublicationAllowed,
  publishedNativeFromOutput,
} from '../scripts/native-release-needed.mjs';

const runtime = 'a'.repeat(40);
const changed = 'b'.repeat(40);
const published = {
  packageName: 'dev.stef.gaute',
  track: 'alpha',
  versionCode: 1051,
  runtimeVersion: runtime,
  buildFingerprint: runtime,
};
const record = (value: unknown) => 'GAUTE_PLAY_RELEASE=' + JSON.stringify(value);

test('native publication needs a changed runtime and explicit manual dispatch', () => {
  for (const [next, event, explicit, required, publish] of [
    [runtime, 'push', undefined, false, false],
    [changed, 'push', undefined, true, false],
    [changed, 'push', 'true', true, false],
    [changed, 'workflow_dispatch', undefined, true, false],
    [changed, 'workflow_dispatch', 'false', true, false],
    [runtime, 'workflow_dispatch', 'true', false, false],
    [changed, 'workflow_dispatch', 'true', true, true],
    [changed, 'workflow_dispatch', true, true, false],
    [changed, 'pull_request', 'true', true, false],
  ] as const) {
    assert.equal(nativeReleaseNeeded(next, published), required);
    assert.equal(nativePublicationAllowed(next, published, event, explicit), publish);
  }
  // A queued manual job must re-read publication state after another job wins.
  assert.equal(
    nativePublicationAllowed(
      changed,
      { ...published, runtimeVersion: changed, buildFingerprint: changed },
      'workflow_dispatch',
      'true',
    ),
    false,
  );
});

test('the installed Play runtime and its audited native build inputs are distinct identities', () => {
  const play = {
    ...published,
    runtimeVersion: '0ac4c5310e30e8ff161253299ab56c63f72c8b1e',
    buildFingerprint: '80c36f6e4ba8009c610a7c345960b9320d5a4615',
  };
  assert.equal(nativeReleaseNeeded(play.buildFingerprint, play), false);
  assert.equal(
    nativePublicationAllowed(play.buildFingerprint, play, 'workflow_dispatch', 'true'),
    false,
  );
  assert.equal(nativeReleaseNeeded(changed, play), true);
  assert.throws(() => nativeReleaseNeeded(changed, { ...play, buildFingerprint: undefined }));
});

test('an uploaded runtime waiting for Play review cannot create another binary', () => {
  const candidate = {
    ...published,
    versionCode: 1052,
    runtimeVersion: changed,
    buildFingerprint: changed,
  };
  assert.equal(
    nativePublicationAllowed(changed, published, 'workflow_dispatch', 'true', candidate),
    false,
  );
  assert.equal(
    nativePublicationAllowed(changed, published, 'workflow_dispatch', 'true', {
      ...candidate,
      versionCode: 1050,
    }),
    true,
  );
  assert.throws(() =>
    nativePublicationAllowed(changed, published, 'workflow_dispatch', 'true', {
      ...candidate,
      track: 'internal',
    }),
  );
});

test('invalid runtime or missing publication state cannot authorize a binary', () => {
  for (const value of [undefined, '', 'gaute-native-5', {}, 123])
    assert.throws(() => nativeReleaseNeeded(value, published), /Invalid Android fingerprint/);
  for (const value of [undefined, null, {}, [], runtime, { runtimeVersion: 'broken' }]) {
    assert.throws(() => nativeReleaseNeeded(runtime, value), /published Play release/);
    assert.throws(() => nativePublicationAllowed(runtime, value, 'workflow_dispatch', 'true'));
  }
});

test('SSH status footers are ignored while missing, malformed or duplicate records fail closed', () => {
  const footer = '\n===\n✅ Successfully executed commands to all hosts.\n===\n';
  assert.deepEqual(publishedNativeFromOutput(record(published) + footer), published);
  for (const value of [
    '',
    footer,
    'GAUTE_PLAY_RELEASE=broken\n' + footer,
    record(published) + '\n' + record(published),
  ])
    assert.throws(() => publishedNativeFromOutput(value));
});

test('CLI emits independent diagnostics/publication outputs and fails before outputs on invalid state', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'gaute-native-policy-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  let counter = 0;
  const run = (next: string, event: string, explicit = '', state = record(published)) => {
    const output = path.join(root, 'output-' + counter);
    const summary = path.join(root, 'summary-' + counter++);
    const result = spawnSync(
      process.execPath,
      [path.resolve('scripts/native-release-needed.mjs')],
      {
        encoding: 'utf8',
        env: {
          ...process.env,
          GAUTE_RUNTIME_VERSION: next,
          GAUTE_PUBLISHED_PLAY: state,
          GITHUB_EVENT_NAME: event,
          GAUTE_PUBLISH_NATIVE: explicit,
          GAUTE_FORCE_NATIVE: 'true',
          GITHUB_OUTPUT: output,
          GITHUB_STEP_SUMMARY: summary,
        },
      },
    );
    return {
      ...result,
      output: existsSync(output) ? readFileSync(output, 'utf8') : '',
      summary: existsSync(summary) ? readFileSync(summary, 'utf8') : '',
    };
  };
  for (const [next, event, explicit, required, publish] of [
    [runtime, 'push', '', false, false],
    [changed, 'push', '', true, false],
    [changed, 'push', 'true', true, false],
    [changed, 'workflow_dispatch', '', true, false],
    [runtime, 'workflow_dispatch', 'true', false, false],
    [changed, 'workflow_dispatch', 'true', true, true],
  ] as const) {
    const result = run(next, event, explicit);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.output, `required=${required}\npublish=${publish}\n`);
    assert.equal(result.summary, result.stdout);
    assert.match(
      result.stdout,
      !required ? /use OTA/ : publish ? /manual publication authorized/ : /review required/,
    );
  }
  assert.equal(
    run(
      changed,
      'workflow_dispatch',
      'true',
      record({ ...published, runtimeVersion: changed, buildFingerprint: changed }),
    ).output,
    'required=false\npublish=false\n',
  );
  const pending = run(
    changed,
    'workflow_dispatch',
    'true',
    record(published) +
      '\nGAUTE_PLAY_CANDIDATE=' +
      JSON.stringify({
        ...published,
        runtimeVersion: changed,
        buildFingerprint: changed,
        versionCode: 1052,
      }),
  );
  assert.equal(pending.status, 0, pending.stderr);
  assert.equal(pending.output, 'required=true\npublish=false\n');
  assert.match(pending.stdout, /already uploaded to Play/);
  for (const [next, state] of [
    ['bad-runtime', record(published)],
    [runtime, ''],
    [runtime, 'GAUTE_PLAY_RELEASE=broken'],
    [runtime, record({})],
    [runtime, record(null)],
    [runtime, record(published) + '\n' + record(published)],
  ]) {
    const result = run(next, 'workflow_dispatch', 'true', state);
    assert.notEqual(result.status, 0);
    assert.equal(result.output, '', 'Invalid state must not emit publication permission');
    assert.equal(result.summary, '');
  }
});
