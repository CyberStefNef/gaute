import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const helper = path.resolve('scripts/prepare-ios-ota-baseline.mjs');
const releasedRuntime = '201704cda915da4aae6c04780783fa50ce2d727a';
const baselineConfig = "export default { orientation: 'portrait' };\r\n// Preserve me.\r\n";
const currentConfig = Buffer.from(
  "export default { orientation: 'default' };\r\n// Preserve me.\r\n",
);

function fixture(t: TestContext) {
  const root = mkdtempSync(path.join(tmpdir(), 'gaute-ios-ota-baseline-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  const commit = (message: string) => {
    git('add', 'app.config.ts');
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', message);
    return git('rev-parse', 'HEAD');
  };
  git('init', '--quiet');
  writeFileSync(path.join(root, 'app.config.ts'), baselineConfig);
  const baseline = commit('Released native configuration');
  writeFileSync(path.join(root, 'app.config.ts'), currentConfig);
  commit('Future native configuration');
  mkdirSync(path.join(root, 'bin'));
  for (const command of ['npx', 'npm']) {
    const file = path.join(root, 'bin', command);
    writeFileSync(
      file,
      `#!/usr/bin/env node
const fs = require('node:fs');
const command = ${JSON.stringify(command)};
fs.appendFileSync('calls.jsonl', JSON.stringify({
  command,
  args: process.argv.slice(2),
  config: fs.readFileSync('app.config.ts', 'utf8'),
  variant: process.env.APP_VARIANT,
  nodeEnv: process.env.NODE_ENV,
  runtime: process.env.GAUTE_IOS_RUNTIME_VERSION,
}) + '\\n');
if (command === 'npx') {
  if (process.env.TEST_RESOLVE_FAILURE === '1') process.exit(71);
  if (process.env.TEST_INVALID_JSON === '1') process.stdout.write('invalid json');
  else process.stdout.write(JSON.stringify({ runtimeVersion: process.env.TEST_RUNTIME }));
} else if (process.env.TEST_PUBLISH_FAILURE === '1') process.exit(72);
`,
    );
    chmodSync(file, 0o755);
  }
  const environmentFile = path.join(root, 'github.env');
  writeFileSync(environmentFile, 'EXISTING=value\n');
  const run = (
    environment: Record<string, string | undefined> = {},
    args = ['--native-ref', baseline],
  ) =>
    spawnSync(process.execPath, [helper, ...args], {
      cwd: root,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: path.join(root, 'bin') + path.delimiter + process.env.PATH,
        APP_VARIANT: 'development',
        NODE_ENV: 'test',
        EXPO_UPDATES_FINGERPRINT_OVERRIDE: '',
        GAUTE_IOS_RELEASED_RUNTIME: releasedRuntime,
        GAUTE_IOS_RUNTIME_VERSION: 'future-runtime',
        GITHUB_ENV: environmentFile,
        TEST_RUNTIME: releasedRuntime,
        ...environment,
      },
    });
  const calls = () =>
    existsSync(path.join(root, 'calls.jsonl'))
      ? readFileSync(path.join(root, 'calls.jsonl'), 'utf8')
          .trim()
          .split('\n')
          .map((line) => JSON.parse(line))
      : [];
  const assertRestored = () => {
    assert.deepEqual(readFileSync(path.join(root, 'app.config.ts')), currentConfig);
  };
  return { root, baseline, git, commit, run, calls, environmentFile, assertRestored };
}

test('a matching native baseline publishes only iOS and restores exact current configuration', (t) => {
  const { run, calls, environmentFile, assertRestored } = fixture(t);
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  assertRestored();
  assert.deepEqual(
    calls().map(({ command, args, config, variant, nodeEnv }) => ({
      command,
      args,
      config,
      variant,
      nodeEnv,
    })),
    [
      {
        command: 'npx',
        args: [
          'expo-updates',
          'runtimeversion:resolve',
          '--platform',
          'ios',
          '--workflow',
          'managed',
        ],
        config: baselineConfig,
        variant: 'production',
        nodeEnv: 'production',
      },
      {
        command: 'npm',
        args: ['run', 'update:publish', '--', '--platform', 'ios'],
        config: baselineConfig,
        variant: 'production',
        nodeEnv: 'production',
      },
    ],
  );
  assert.equal(calls()[1].runtime, releasedRuntime);
  assert.equal(
    readFileSync(environmentFile, 'utf8'),
    `EXISTING=value\nGAUTE_IOS_RUNTIME_VERSION=${releasedRuntime}\n`,
  );
});

test('a changed fingerprint refuses publication and restores current configuration', (t) => {
  const { run, calls, environmentFile, assertRestored } = fixture(t);
  const result = run({ TEST_RUNTIME: 'f'.repeat(40) });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /does not match the verified released runtime/);
  assertRestored();
  assert.deepEqual(
    calls().map(({ command }) => command),
    ['npx'],
  );
  assert.equal(readFileSync(environmentFile, 'utf8'), 'EXISTING=value\n');
});

test('identical app configurations can publish without an orientation change', (t) => {
  const { root, run, calls } = fixture(t);
  writeFileSync(path.join(root, 'app.config.ts'), baselineConfig);
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(path.join(root, 'app.config.ts'), 'utf8'), baselineConfig);
  assert.equal(calls().length, 2);
});

test('other native configuration changes and ambiguous orientation fields cannot be hidden', (t) => {
  for (const current of [
    Buffer.from(
      currentConfig
        .toString('utf8')
        .replace(
          ' };',
          ", ios: { infoPlist: { NSMicrophoneUsageDescription: 'New permission' } } };",
        ),
    ),
    Buffer.concat([currentConfig, Buffer.from("// orientation: 'default'\n")]),
    Buffer.from(currentConfig.toString('utf8').replace("'default'", "'landscape'")),
  ]) {
    const { root, run, calls, environmentFile } = fixture(t);
    writeFileSync(path.join(root, 'app.config.ts'), current);
    const result = run();
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Only the audited portrait-to-default orientation change/);
    assert.deepEqual(readFileSync(path.join(root, 'app.config.ts')), current);
    assert.deepEqual(calls(), []);
    assert.equal(readFileSync(environmentFile, 'utf8'), 'EXISTING=value\n');
  }
});

test('resolver and publisher failures restore configuration without exporting a runtime', (t) => {
  for (const environment of [
    { TEST_RESOLVE_FAILURE: '1' },
    { TEST_INVALID_JSON: '1' },
    { TEST_PUBLISH_FAILURE: '1' },
  ]) {
    const { run, calls, environmentFile, assertRestored } = fixture(t);
    const result = run(environment);
    assert.notEqual(result.status, 0);
    assertRestored();
    assert.equal(calls().length, environment.TEST_PUBLISH_FAILURE ? 2 : 1);
    assert.equal(readFileSync(environmentFile, 'utf8'), 'EXISTING=value\n');
  }
});

test('only full ancestor commit references and verified runtimes may reach the resolver', (t) => {
  const { root, baseline, git, commit, run, calls, assertRestored } = fixture(t);
  const head = git('rev-parse', 'HEAD');
  git('checkout', '--quiet', '--detach', baseline);
  writeFileSync(path.join(root, 'app.config.ts'), "export default { orientation: 'landscape' };\n");
  const unrelated = commit('Different native branch');
  git('checkout', '--quiet', '--detach', head);
  for (const nativeRef of [baseline.slice(0, 7), 'a'.repeat(40), unrelated, '--all']) {
    const result = run({}, ['--native-ref', nativeRef]);
    assert.notEqual(result.status, 0);
    assertRestored();
  }
  for (const environment of [
    { GAUTE_IOS_RELEASED_RUNTIME: '' },
    { GAUTE_IOS_RELEASED_RUNTIME: 'invalid' },
    { EXPO_UPDATES_FINGERPRINT_OVERRIDE: releasedRuntime },
  ]) {
    assert.notEqual(run(environment).status, 0);
    assertRestored();
  }
  assert.deepEqual(calls(), []);
});
