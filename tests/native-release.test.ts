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
const published = { runtimeVersion: runtime };
const record = (value: unknown) => 'GAUTE_NATIVE_RELEASE=' + JSON.stringify(value);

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
    nativePublicationAllowed(changed, { runtimeVersion: changed }, 'workflow_dispatch', 'true'),
    false,
  );
});

test('invalid runtime or missing publication state cannot authorize a binary', () => {
  for (const value of [undefined, '', 'gaute-native-5', {}, 123])
    assert.throws(() => nativeReleaseNeeded(value, published), /Invalid Android fingerprint/);
  for (const value of [undefined, null, {}, [], runtime, { runtimeVersion: 'broken' }]) {
    assert.throws(() => nativeReleaseNeeded(runtime, value), /published native runtime/);
    assert.throws(() => nativePublicationAllowed(runtime, value, 'workflow_dispatch', 'true'));
  }
});

test('SSH status footers are ignored while missing, malformed or duplicate records fail closed', () => {
  const footer = '\n===\n✅ Successfully executed commands to all hosts.\n===\n';
  assert.deepEqual(publishedNativeFromOutput(record(published) + footer), published);
  for (const value of [
    '',
    footer,
    'GAUTE_NATIVE_RELEASE=broken\n' + footer,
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
          GAUTE_PUBLISHED_NATIVE: state,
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
    run(changed, 'workflow_dispatch', 'true', record({ runtimeVersion: changed })).output,
    'required=false\npublish=false\n',
  );
  for (const [next, state] of [
    ['bad-runtime', record(published)],
    [runtime, ''],
    [runtime, 'GAUTE_NATIVE_RELEASE=broken'],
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
