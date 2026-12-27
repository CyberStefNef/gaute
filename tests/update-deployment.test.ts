import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  rmSync,
  symlinkSync,
  readlinkSync,
  chmodSync,
  readdirSync,
  existsSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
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

test('activation publishes both OTA platforms and rollback restores both after a partial failure', (t) => {
  for (const failIos of [false, true]) {
    const root = mkdtempSync(path.join(tmpdir(), 'gaute-ota-deploy-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const app = path.join(root, 'app'),
      state = path.join(root, 'state');
    mkdirSync(path.join(state, 'backups'), { recursive: true });
    const old = path.join(app, 'releases/github-1-1-' + 'a'.repeat(40));
    const next = path.join(app, 'releases/github-2-1-' + 'b'.repeat(40));
    const write = (file: string, value: string) => {
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, value);
    };
    write(path.join(old, 'release.json'), JSON.stringify({ runNumber: 1, runAttempt: 1 }));
    write(path.join(next, 'release.json'), JSON.stringify({ runNumber: 2, runAttempt: 1 }));
    write(path.join(next, 'web/index.html'), 'Gaute');
    write(path.join(next, 'updates/assets/asset'), 'content addressed');
    mkdirSync(path.join(state, 'updates/assets'), { recursive: true });
    const previous: Record<string, string> = {};
    const runtimeFor = (platform: string) =>
      platform === 'android' ? androidRuntime : 'ios-runtime';
    for (const platform of ['android', 'ios']) {
      const prefix = platform === 'ios' ? 'updates/ios' : 'updates';
      const payload = (id: string) =>
        JSON.stringify({
          manifest: JSON.stringify({
            id,
            runtimeVersion: runtimeFor(platform),
            metadata: { platform },
            extra: {
              expoClient: {
                runtimeVersion: runtimeFor(platform),
                android: { package: 'dev.stef.gaute' },
              },
            },
            launchAsset: { hash: 'same-launch' },
            assets: [],
          }),
          signature: 'signed',
        });
      previous[platform] = payload('old-' + platform);
      for (const relative of ['current.json', 'runtimes/' + runtimeFor(platform) + '.json']) {
        write(path.join(state, prefix, relative), previous[platform]);
        write(path.join(next, prefix, relative), payload('new-' + platform));
      }
    }
    write(
      path.join(next, 'scripts/deploy/update-runtime-plan.mjs'),
      readFileSync('scripts/deploy/update-runtime-plan.mjs', 'utf8'),
    );
    assert.deepEqual(updateRuntimePlan(path.join(next, 'updates')), [
      ['android', androidRuntime],
      ['ios', 'ios-runtime'],
    ]);
    write(
      path.join(root, 'service.env'),
      'GAUTE_WEB_DIR=previous\nGAUTE_PLAY_RELEASE_FILE=previous\n',
    );
    mkdirSync(path.join(root, 'systemd'));
    symlinkSync(old, path.join(app, 'current'));
    for (const name of [
      'prune-releases.mjs',
      'gaute-release-cleanup.service',
      'gaute-release-cleanup.timer',
    ])
      write(path.join(next, 'scripts/deploy', name), 'fixture');
    const files: string[] = [];
    function collect(directory: string) {
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const file = path.join(directory, entry.name);
        if (entry.isDirectory()) collect(file);
        else files.push(file);
      }
    }
    collect(next);
    write(
      path.join(next, 'SHA256SUMS'),
      files
        .map(
          (file) =>
            createHash('sha256').update(readFileSync(file)).digest('hex') +
            '  ' +
            path.relative(next, file),
        )
        .join('\n') + '\n',
    );
    const script = readFileSync('scripts/deploy/install-release.sh', 'utf8')
      .replaceAll('/opt/gaute', app)
      .replaceAll('/var/lib/gaute', state)
      .replaceAll('/etc/gaute/gaute.env', path.join(root, 'service.env'))
      .replaceAll('/etc/systemd/system/', path.join(root, 'systemd/'))
      .replaceAll('/usr/local/bin/node', process.execPath);
    assert.equal(script.includes('/opt/gaute'), false);
    write(path.join(root, 'activate.sh'), script);
    for (const [name, body] of Object.entries({
      sudo: '#!/bin/sh\nif [ "$1" = -n ]; then shift; fi\nexec "$@"\n',
      systemctl: '#!/bin/sh\nexit 0\n',
      curl: '#!/bin/sh\nexit 0\n',
      install:
        '#!/bin/sh\nif [ "$GAUTE_TEST_FAIL_IOS" = 1 ]; then case "$*" in *updates/ios/runtimes*) exit 23;; esac; fi\nexec /usr/bin/install "$@"\n',
    })) {
      const file = path.join(root, 'bin', name);
      write(file, body);
      chmodSync(file, 0o755);
    }
    const result = spawnSync('bash', [path.join(root, 'activate.sh'), next], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: path.join(root, 'bin') + path.delimiter + process.env.PATH,
        GAUTE_TEST_FAIL_IOS: failIos ? '1' : '0',
      },
    });
    assert.equal(result.status, failIos ? 1 : 0, result.stdout + result.stderr);
    assert.equal(readlinkSync(path.join(app, 'current')), failIos ? old : next);
    for (const platform of ['android', 'ios']) {
      const prefix = platform === 'ios' ? 'updates/ios' : 'updates';
      const current = readFileSync(path.join(state, prefix, 'current.json'), 'utf8');
      assert.equal(
        JSON.parse(JSON.parse(current).manifest).id,
        (failIos ? 'old-' : 'new-') + platform,
      );
      assert.equal(
        readFileSync(
          path.join(state, prefix, 'runtimes/' + runtimeFor(platform) + '.json'),
          'utf8',
        ),
        current,
      );
    }
    assert.equal(existsSync(path.join(next, '.activated')), !failIos);
  }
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
