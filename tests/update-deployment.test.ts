import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { updateRuntimePlan } from '../scripts/deploy/update-runtime-plan.mjs';

const androidRuntime = '0ac4c5310e30e8ff161253299ab56c63f72c8b1e';

test('runtime plans select only the canonical Android and iOS manifests', (t) => {
  for (const runtime of [androidRuntime, 'f'.repeat(40)]) {
    const root = mkdtempSync(path.join(tmpdir(), 'gaute-current-runtime-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    for (const platform of ['android', 'ios']) {
      const folder = platform === 'ios' ? path.join(root, 'ios') : root;
      const selected = platform === 'android' ? runtime : 'ios-runtime';
      mkdirSync(path.join(folder, 'runtimes'), { recursive: true });
      const packet = JSON.stringify({
        manifest: JSON.stringify({
          id: platform,
          runtimeVersion: selected,
          metadata: { platform },
          extra: {
            expoClient: { runtimeVersion: selected, android: { package: 'dev.stef.gaute' } },
          },
        }),
        signature: 'signed',
      });
      writeFileSync(path.join(folder, 'current.json'), packet);
      writeFileSync(path.join(folder, 'runtimes', selected + '.json'), packet);
      writeFileSync(path.join(folder, 'runtimes', 'unrelated.json'), 'not a current manifest');
    }
    assert.deepEqual(updateRuntimePlan(root), [
      ['android', runtime],
      ['ios', 'ios-runtime'],
    ]);
    const currentFile = path.join(root, 'current.json');
    const runtimeFile = path.join(root, 'runtimes', runtime + '.json');
    const valid = readFileSync(currentFile, 'utf8');
    for (const fields of [
      { metadata: undefined },
      { metadata: { platform: 'ios' } },
      { metadata: { platform: 'android', version: 1 } },
      { extra: { expoClient: { runtimeVersion: runtime, android: { package: 'wrong.package' } } } },
      {
        extra: {
          expoClient: { runtimeVersion: 'different', android: { package: 'dev.stef.gaute' } },
        },
      },
    ]) {
      const packet = JSON.parse(valid);
      packet.manifest = JSON.stringify({ ...JSON.parse(packet.manifest), ...fields });
      writeFileSync(currentFile, JSON.stringify(packet));
      writeFileSync(runtimeFile, JSON.stringify(packet));
      assert.throws(() => updateRuntimePlan(root), /Invalid android|metadata/);
    }
  }
});

test('code deployment preserves the independently published catalogue and venue index', () => {
  const workflow = readFileSync('.github/workflows/ci.yml', 'utf8');
  const deploy = workflow.slice(workflow.indexOf('\n  deploy:'));
  assert.match(deploy, /npx convex deploy --yes/);
  assert.doesNotMatch(deploy, /convex import[^\n]*--table venues|api\/catalogue/);
});

test('deployment preserves existing identity keys with names-only CLI output and stops when listing fails', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'gaute-provision-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const workflow = readFileSync('.github/workflows/ci.yml', 'utf8');
  const start = workflow.indexOf('existing=$(');
  const end = workflow.indexOf('# Validate what the backend', start);
  assert.ok(start > 0 && end > start);
  const provision = workflow.slice(start, end);
  const calls = path.join(root, 'calls');
  const names = [
    'BETTER_AUTH_SECRET',
    'GAUTE_PRIVATE_DATA_KEYS',
    'GAUTE_SOCIAL_WEB_ORIGIN',
    'GAUTE_PUBLIC_SITE_URL',
  ];
  for (const [existing, fail, expected] of [
    [names, false, []],
    [[names[0], names[2], names[3]], false, [names[1]]],
    [[], true, []],
  ] as const) {
    rmSync(calls, { force: true });
    const result = spawnSync('bash', ['-seu'], {
      encoding: 'utf8',
      env: {
        ...process.env,
        EXISTING: existing.join('\n'),
        FAIL_LIST: String(fail),
        CALLS: calls,
        BETTER_AUTH_SECRET: 'synthetic-'.repeat(4),
        GAUTE_PRIVATE_DATA_KEYS: JSON.stringify({
          active: 'test',
          keys: { test: Buffer.alloc(32, 1).toString('base64') },
        }),
        GAUTE_SOCIAL_WEB_ORIGIN: 'https://gaute.beer',
      },
      input: `set -o pipefail
npx() {
  if [[ "$*" == "convex env list --names-only" ]]; then
    [[ "$FAIL_LIST" == false ]] || return 1
    printf '%s\n' "$EXISTING"
  elif [[ "$1 $2 $3" == "convex env set" ]]; then
    printf '%s\n' "$4" >> "$CALLS"
  else
    return 19
  fi
}
${provision}`,
    });
    assert.equal(result.status === 0, !fail, result.stderr);
    const written = existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n') : [];
    assert.deepEqual(written, expected);
  }
});
