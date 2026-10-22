import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

const runtime = 'a'.repeat(40);
const changedRuntime = 'b'.repeat(40);

function activate(
  t: TestContext,
  {
    publishedRuntime = runtime,
    publishedVersion = 1051,
    nextRuntime = changedRuntime,
    nextVersion = 1052,
    preparedUpdate = true,
    publishedRecord = true,
  }: {
    publishedRuntime?: string;
    publishedVersion?: number;
    nextRuntime?: string;
    nextVersion?: number;
    preparedUpdate?: boolean;
    publishedRecord?: boolean;
  },
) {
  const root = mkdtempSync(path.join(tmpdir(), 'gaute-native-deploy-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const app = path.join(root, 'app');
  const state = path.join(root, 'state');
  const previous = path.join(app, 'native-releases/github-1-1-' + 'a'.repeat(40));
  const next = path.join(app, 'native-releases/github-2-1-' + 'b'.repeat(40));
  const effects = path.join(root, 'effects');
  const write = (file: string, contents: string) => {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, contents);
  };
  write(
    path.join(previous, 'native-release.json'),
    JSON.stringify({ runtimeVersion: publishedRuntime, versionCode: publishedVersion }),
  );
  write(path.join(previous, 'gaute.apk'), 'previous signed APK fixture');
  write(
    path.join(next, 'native-release.json'),
    JSON.stringify({ runtimeVersion: nextRuntime, versionCode: nextVersion }),
  );
  write(path.join(next, 'gaute.apk'), 'candidate signed APK fixture');
  mkdirSync(state, { recursive: true });
  if (preparedUpdate)
    write(
      path.join(state, 'updates/runtimes', nextRuntime + '.json'),
      'prepared signed OTA fixture',
    );
  write(path.join(root, 'service.env'), `GAUTE_APK_FILE=${app}/native-current/gaute.apk\n`);
  symlinkSync(previous, path.join(app, 'native-current'));
  write(
    path.join(next, 'SHA256SUMS'),
    ['gaute.apk', 'native-release.json']
      .map((name) => {
        const hash = createHash('sha256')
          .update(readFileSync(path.join(next, name)))
          .digest('hex');
        return hash + '  ' + name;
      })
      .join('\n') + '\n',
  );
  const script = readFileSync('scripts/deploy/install-native.sh', 'utf8')
    .replaceAll('/opt/gaute', app)
    .replaceAll('/var/lib/gaute', state)
    .replaceAll('/etc/gaute/gaute.env', path.join(root, 'service.env'))
    .replaceAll('/usr/local/bin/node', process.execPath);
  write(path.join(root, 'activate.sh'), script);
  for (const [name, contents] of Object.entries({
    sudo: '#!/bin/sh\nif [ "$1" = -n ]; then shift; fi\nexec "$@"\n',
    curl: '#!/bin/sh\nprintf "curl\\n" >> "$GAUTE_TEST_EFFECTS"\n',
    systemctl: '#!/bin/sh\nprintf "systemctl\\n" >> "$GAUTE_TEST_EFFECTS"\n',
  })) {
    const file = path.join(root, 'bin', name);
    write(file, contents);
    chmodSync(file, 0o755);
  }
  if (!publishedRecord) rmSync(path.join(previous, 'native-release.json'));
  const result = spawnSync('bash', [path.join(root, 'activate.sh'), next], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: path.join(root, 'bin') + path.delimiter + process.env.PATH,
      GAUTE_TEST_EFFECTS: effects,
    },
  });
  return {
    result,
    previous,
    next,
    selected: readlinkSync(path.join(app, 'native-current')),
    rollbackPointer: existsSync(path.join(app, 'native-previous')),
    activated: existsSync(path.join(next, '.activated')),
    effects: existsSync(effects) ? readFileSync(effects, 'utf8').trim().split('\n') : [],
  };
}

test('a higher version with the same native runtime retains the APK and uses OTA', (t) => {
  const run = activate(t, { nextRuntime: runtime, preparedUpdate: false });
  assert.equal(run.result.status, 0, run.result.stdout + run.result.stderr);
  assert.match(run.result.stdout, /Native runtime is unchanged.*Use OTA/);
  assert.equal(run.selected, run.previous);
  assert.equal(run.activated, false);
  assert.equal(run.rollbackPointer, false);
  assert.deepEqual(run.effects, []);
});

test('a higher version with a changed native runtime activates the new APK', (t) => {
  const run = activate(t, {});
  assert.equal(run.result.status, 0, run.result.stdout + run.result.stderr);
  assert.equal(run.selected, run.next);
  assert.equal(run.activated, true);
  assert.equal(run.rollbackPointer, true);
  assert.deepEqual(run.effects, ['curl', 'systemctl']);
});

test('an older version with a changed runtime retains the newer published APK', (t) => {
  const run = activate(t, { nextVersion: 1050 });
  assert.equal(run.result.status, 0, run.result.stdout + run.result.stderr);
  assert.match(run.result.stdout, /already published or superseded/);
  assert.equal(run.selected, run.previous);
  assert.equal(run.activated, false);
  assert.equal(run.rollbackPointer, false);
  assert.deepEqual(run.effects, []);
});

test('an invalid published native runtime refuses activation without changing pointers', (t) => {
  const run = activate(t, { publishedRuntime: 'invalid-native-runtime' });
  assert.equal(run.result.status, 1, run.result.stdout + run.result.stderr);
  assert.match(run.result.stderr, /Invalid published native release metadata/);
  assert.equal(run.selected, run.previous);
  assert.equal(run.activated, false);
  assert.equal(run.rollbackPointer, false);
  assert.deepEqual(run.effects, []);
});

test('a missing published native record refuses activation without changing pointers', (t) => {
  const run = activate(t, { publishedRecord: false });
  assert.equal(run.result.status, 1, run.result.stdout + run.result.stderr);
  assert.match(run.result.stderr, /Missing published native release metadata/);
  assert.equal(run.selected, run.previous);
  assert.equal(run.activated, false);
  assert.equal(run.rollbackPointer, false);
  assert.deepEqual(run.effects, []);
});
