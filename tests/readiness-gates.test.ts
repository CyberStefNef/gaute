import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';

// Exercise the actual CLI, Git inventory and Node reporter. Only external
// npm/npx work and the restore backend helper are replaced. These tests establish
// the evidence gate's contract; they do not establish application coverage.
const boundaries = [
  'before_request',
  'committed_response_lost',
  'followup_read_fails',
  'local_save_fails',
  'active_identity_changes',
  'reload',
  'concurrent_actors',
  'retry',
  'cancel_or_delete',
];
const evidence = {
  file: 'tests/fixture.test.ts',
  name: '^required behavior$',
  kind: 'fixture-behavior',
};
const passingTest = `
import test from 'node:test';
import assert from 'node:assert/strict';
import { contractValue } from '../src/contract';
test('required behavior', () => assert.equal(contractValue, 42));
`;
type Action = {
  id: string;
  sources: string[];
  required: string[];
  evidence: Record<string, (typeof evidence)[]>;
  notApplicable?: Record<string, string>;
};

function fixture(t: TestContext, testSource = passingTest) {
  const temporary = mkdtempSync(path.join(os.tmpdir(), 'gaute-readiness-contract-'));
  const root = path.join(temporary, 'repo'),
    bin = path.join(temporary, 'bin'),
    commandLog = path.join(temporary, 'commands.jsonl');
  t.after(() => rmSync(temporary, { recursive: true, force: true }));
  mkdirSync(root);
  mkdirSync(bin);
  const write = (file: string, value: string) => {
    const destination = path.join(root, file);
    mkdirSync(path.dirname(destination), { recursive: true });
    writeFileSync(destination, value);
  };
  write('.gitignore', 'artifacts\nnode_modules\n.env*\n.private/\n');
  symlinkSync(path.resolve('node_modules'), path.join(root, 'node_modules'), 'dir');
  for (const file of ['scripts/readiness.mjs', 'scripts/readiness-events.mjs'])
    write(file, readFileSync(file, 'utf8'));
  write('src/contract.ts', 'export const contractValue = 42;\n');
  write('convex/groups.ts', 'export {};\n');
  write('convex/_generated/api.js', '// Fixture generated runtime bytes.\n');
  write('tests/fixture.test.ts', testSource);
  write('docs/notes.md', 'Initial documentation.\n');
  write(
    'tests/restore.integration.mjs',
    `
import { appendFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
const [mode, file] = process.argv.slice(2);
appendFileSync(process.env.READINESS_FIXTURE_LOG, JSON.stringify({
  restore: mode, file, directoryMode: statSync(path.dirname(file)).mode & 0o777,
}) + '\\n');
if (mode === 'seed') writeFileSync(file, 'private fixture credential', { mode: 0o600, flag: 'wx' });
if (process.env.READINESS_FIXTURE_FAIL_RESTORE === mode) throw Error('Injected restore failure');
`,
  );
  const shim = `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
const command = path.basename(process.argv[1]);
fs.appendFileSync(process.env.READINESS_FIXTURE_LOG, JSON.stringify({
  command, args,
  integrationUrl: process.env.CONVEX_INTEGRATION_URL,
  selfHostedUrl: process.env.CONVEX_SELF_HOSTED_URL,
  deployment: process.env.CONVEX_DEPLOYMENT,
  deployKeyPresent: !!process.env.CONVEX_DEPLOY_KEY,
}) + '\\n');
const write = (file, contents) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, contents);
};
if (process.env.READINESS_FIXTURE_CHANGE_DURING_RUN)
  write('docs/notes.md', 'Changed while verification was executing.');
if (process.env.READINESS_FIXTURE_CHANGE_PRIVATE_DURING_RUN)
  write('.private/google.json', 'Private configuration changed while building.');
if (command === 'npm' && args.join(' ') === 'run build') {
  write('artifacts/gaute-release/SHA256SUMS', 'fixture checksums');
  write('artifacts/gaute-release/release.json', '{}');
  write('artifacts/gaute-release/server/hosted/index.mjs', 'export const fixture = true;');
  write('artifacts/gaute-release/web/index.html', '<main>Fixture web release</main>');
}
if (command === 'npx' && args[0] === 'expo') {
  const output = args[args.indexOf('--output-dir') + 1];
  write(output + '/metadata.json', '{}');
  for (const platform of ['android', 'ios'])
    write(output + '/_expo/static/js/' + platform + '/fixture.hbc', platform);
  write(output + '/assets/fixture.png', Buffer.from([137, 80, 78, 71]));
}
if (command === 'npx' && args[0] === 'convex' && args[1] === 'export')
  write(args[args.indexOf('--path') + 1], 'isolated fixture archive');
if (process.env.READINESS_FIXTURE_FAIL_COMMAND === args[1]) process.exit(17);
`;
  for (const name of ['npm', 'npx']) writeFileSync(path.join(bin, name), shim, { mode: 0o755 });
  const manifest = {
    version: 1,
    exclusions: [{ pattern: '^docs/' }, { pattern: '^tests/' }],
    areas: [
      {
        id: 'fixture',
        limits: 'Ownership is inventory only, and the fixture has one behavioral assertion.',
        files: [
          '.gitignore',
          'scripts/readiness.mjs',
          'scripts/readiness-events.mjs',
          'src/contract.ts',
          'convex/groups.ts',
          'convex/_generated/api.js',
        ],
        invariants: [{ id: 'required-behavior', required: true, evidence: [evidence] }],
      },
    ],
    entrypoints: [] as string[],
    automatedGates: ['tests'],
    externalAcceptance: [{ id: 'physical-device', acceptance: 'An actual device session.' }],
  };
  const lifecycle: { boundaries: string[]; actions: Action[] } = {
    boundaries: [...boundaries],
    actions: [
      {
        id: 'fixture-action',
        sources: ['src/contract.ts'],
        required: ['retry'],
        evidence: { retry: [evidence] },
      },
    ],
  };
  const saveLedger = () => {
    write('docs/readiness-coverage.json', JSON.stringify(manifest));
    write('docs/readiness-lifecycle.json', JSON.stringify(lifecycle));
  };
  saveLedger();
  execFileSync('git', ['init', '-q'], { cwd: root });
  execFileSync('git', ['add', '.'], { cwd: root });
  const readJson = (file: string) => JSON.parse(readFileSync(path.join(root, file), 'utf8'));
  const run = (mode: string, overrides: Record<string, string> = {}, ...args: string[]) => {
    const environment: NodeJS.ProcessEnv = {
      ...process.env,
      PATH: bin + path.delimiter + process.env.PATH,
      READINESS_FIXTURE_LOG: commandLog,
      CONVEX_SELF_HOSTED_URL: 'http://127.0.0.1:43210',
      CONVEX_INTEGRATION_URL: '',
      CONVEX_SELF_HOSTED_ADMIN_KEY: 'dummy-isolated-fixture-key',
      CONVEX_DEPLOYMENT: 'prod:must-be-cleared',
      CONVEX_DEPLOY_KEY: 'dummy-must-be-cleared',
      GOOGLE_SERVICES_JSON: '',
      GAUTE_UPDATE_KEY: '',
      GAUTE_PLAY_RELEASE_FILE: '',
      GAUTE_PLAY_SERVICE_ACCOUNT_FILE: '',
      __EXPO_ENV_LOADED: '',
      __EXPO_CONFIG_MODE: '',
      EXPO_UNSAFE_DOTENV_KEYS: '',
      ...overrides,
    };
    // The fixture runs a separate Node test invocation, not a recursive call to
    // this worker's node:test harness or a writer to its V8 coverage directory.
    delete environment.NODE_TEST_CONTEXT;
    delete environment.NODE_V8_COVERAGE;
    return spawnSync(process.execPath, ['scripts/readiness.mjs', mode, ...args], {
      cwd: root,
      encoding: 'utf8',
      timeout: 60000,
      maxBuffer: 4 * 1024 * 1024,
      env: environment,
    });
  };
  const succeeds = (mode: string, environment: Record<string, string> = {}, ...args: string[]) => {
    const result = run(mode, environment, ...args);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    return result;
  };
  const report = (environment: Record<string, string> = {}) => {
    succeeds('report', environment, '--report-only');
    return readJson('artifacts/readiness/report.json');
  };
  const inventory = () => JSON.parse(succeeds('inventory').stdout);
  const commands = () =>
    existsSync(commandLog)
      ? readFileSync(commandLog, 'utf8')
          .trim()
          .split('\n')
          .map((line) => JSON.parse(line))
      : [];
  return {
    root,
    write,
    readJson,
    manifest,
    lifecycle,
    saveLedger,
    run,
    succeeds,
    report,
    inventory,
    commands,
  };
}

test('readiness CLI records actual named tests while keeping device acceptance and review closure separate', (t) => {
  const f = fixture(t);
  f.succeeds('tests');
  const result = f.report();
  assert.equal(result.gates.tests, 'passed');
  assert.equal(result.invariants[0].status, 'passed');
  assert.equal(result.lifecycle.find((cell: any) => cell.boundary === 'retry').status, 'passed');
  assert.equal(result.requiredEvidencePassed, true);
  assert.equal(result.reviewClosure, false);
  assert.equal(result.automatedPassed, false);
  assert.equal(result.releaseReady, false);
  assert.equal(result.externalAcceptance[0].status, 'unverified');
});

test('readiness CLI requires two clean independent reviews of the full current digest despite reusable test evidence', (t) => {
  const f = fixture(t);
  f.succeeds('tests');
  const review = (reviewer: string, approach: string, unresolvedFindings: string[] = []) => ({
    reviewer,
    approach,
    sourceDigest: f.inventory().sourceDigest,
    reviewedAt: new Date().toISOString(),
    unresolvedFindings,
  });
  const saveReview = (name: string, value: unknown) =>
    f.write('artifacts/readiness/reviews/' + name + '.json', JSON.stringify(value));
  saveReview('behavior', review('reviewer-one', 'behavioral-contract'));
  assert.equal(f.report().reviewClosure, false, 'One reviewer cannot close the audit');
  saveReview('evidence', review('reviewer-one', 'evidence-audit'));
  assert.equal(
    f.report().reviewClosure,
    false,
    'One identity cannot satisfy both independent reviews',
  );
  saveReview('evidence', review('reviewer-two', 'evidence-audit', ['Unresolved fixture finding']));
  assert.equal(f.report().reviewClosure, false);
  saveReview('evidence', review('reviewer-two', 'evidence-audit'));
  const closed = f.report();
  assert.equal(closed.reviewClosure, true);
  assert.equal(closed.automatedPassed, true);
  assert.equal(closed.releaseReady, false);
  assert.equal(closed.externalAcceptance[0].status, 'unverified');
  f.write('docs/notes.md', 'Changed contract after reviewers signed off.\n');
  const changed = f.report();
  assert.equal(changed.gates.tests, 'passed');
  assert.equal(changed.requiredEvidencePassed, true);
  assert.equal(
    changed.reviewClosure,
    false,
    'A documentation edit still invalidates full-tree reviews',
  );
  assert.equal(changed.automatedPassed, false);
});

for (const [label, source] of [
  [
    'zero-test suite',
    "import { describe } from 'node:test'; describe('required behavior', () => {});",
  ],
  ['skipped test', "import test from 'node:test'; test.skip('required behavior', () => {});"],
  ['TODO test', "import test from 'node:test'; test.todo('required behavior');"],
]) {
  test(`readiness CLI rejects ${label} as behavioral evidence`, (t) => {
    const f = fixture(t, source);
    const executed = f.run('tests');
    assert.equal(executed.status, 1, executed.stderr + executed.stdout);
    assert.match(executed.stderr, /Missing, failing, cancelled, skipped or TODO test evidence/);
    assert.equal(f.readJson('artifacts/readiness/tests.json').passed, false);
    const result = f.report();
    assert.equal(result.gates.tests, 'failed-or-stale');
    assert.equal(result.invariants[0].status, 'missing');
    assert.equal(result.requiredEvidencePassed, false);
  });
}

test('readiness CLI does not substitute a suite or another named test for required behavior', (t) => {
  const f = fixture(
    t,
    "import test, { describe } from 'node:test'; describe('required behavior', () => {}); test('different behavior', () => {});",
  );
  f.succeeds('tests');
  const result = f.report();
  assert.equal(result.gates.tests, 'passed');
  assert.equal(result.invariants[0].status, 'missing');
  assert.equal(result.requiredEvidencePassed, false);
});

test('readiness CLI discovers multiline, aliased and re-exported Convex exports before ledger acknowledgement', (t) => {
  const f = fixture(t);
  f.succeeds('inventory');
  f.write(
    'convex/groups.ts',
    `const mutation = (value: unknown) => value;
export const multiline =
 mutation({ handler: () => null });
const implementation = mutation({ handler: () => null });
export { implementation as aliased };
export { contractValue as reexported } from '../src/contract';
`,
  );
  const drift = f.run('inventory');
  assert.equal(drift.status, 1);
  assert.match(drift.stderr, /entrypoint inventory changed/);
  f.manifest.entrypoints = ['aliased', 'multiline', 'reexported'].map(
    (name) => 'convex/groups.ts#export:' + name,
  );
  f.saveLedger();
  f.succeeds('inventory');
  assert.equal(
    f.report().requiredEvidencePassed,
    false,
    'Inventory acknowledgement is not evidence',
  );
});

for (const location of ['required', 'evidence', 'notApplicable']) {
  test(`readiness CLI rejects an unknown ${location} lifecycle boundary`, (t) => {
    const f = fixture(t);
    const action = f.lifecycle.actions[0];
    if (location === 'required') action.required.push('retry_typo');
    else if (location === 'evidence') action.evidence.retry_typo = [evidence];
    else action.notApplicable = { retry_typo: 'This is not a recognized boundary.' };
    f.saveLedger();
    const result = f.run('inventory');
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Unknown or missing action boundary/);
  });
}

for (const overlap of ['required', 'evidence']) {
  test(`readiness CLI rejects non-applicability contradicting ${overlap}`, (t) => {
    const f = fixture(t);
    if (overlap === 'evidence') f.lifecycle.actions[0].required = [];
    f.lifecycle.actions[0].notApplicable = {
      retry: 'This explicit reason cannot override evidence.',
    };
    f.saveLedger();
    const result = f.run('inventory');
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Contradictory action boundary/);
  });
}

test('readiness CLI keeps newly required uncovered cells blocked when document changes reuse test evidence', (t) => {
  const f = fixture(t);
  f.succeeds('tests');
  f.lifecycle.actions[0].required.push('reload');
  f.saveLedger();
  const result = f.report();
  assert.equal(result.gates.tests, 'passed');
  const missing = result.lifecycle.find((cell: any) => cell.boundary === 'reload');
  assert.equal(missing.required, true);
  assert.equal(missing.status, 'uncovered');
  assert.equal(result.requiredEvidencePassed, false);
  assert.equal(result.automatedPassed, false);
});

test('readiness CLI reuses tests after documentation edits and invalidates them after relevant source or test edits', (t) => {
  const f = fixture(t);
  f.succeeds('tests');
  const before = f.inventory();
  f.write('docs/notes.md', 'Changed documentation only.\n');
  const after = f.inventory();
  assert.notEqual(after.sourceDigest, before.sourceDigest);
  assert.equal(after.inputDigests.tests, before.inputDigests.tests);
  assert.notEqual(after.inputDigests.static, before.inputDigests.static);
  assert.equal(f.report().gates.tests, 'passed');
  f.write('src/contract.ts', 'export const contractValue = 41;\n');
  assert.equal(f.report().gates.tests, 'failed-or-stale');
  f.write('src/contract.ts', 'export const contractValue = 42;\n');
  assert.equal(f.report().gates.tests, 'passed');
  f.write('tests/fixture.test.ts', passingTest + '\n// Changed the test implementation.\n');
  assert.equal(f.report().gates.tests, 'failed-or-stale');
});

test('readiness CLI invalidates evidence when generated runtime JavaScript changes', (t) => {
  const f = fixture(t);
  f.succeeds('tests');
  assert.equal(f.report().gates.tests, 'passed');
  const before = f.inventory();
  f.write('convex/_generated/api.js', '// Generated runtime behavior changed.\n');
  const after = f.inventory();
  for (const gate of ['tests', 'backend', 'build', 'integration'])
    assert.notEqual(after.inputDigests[gate], before.inputDigests[gate]);
  assert.equal(f.report().gates.tests, 'failed-or-stale');
});

for (const change of ['tampered', 'missing']) {
  test(`readiness CLI rejects ${change} recorded test artifacts`, (t) => {
    const f = fixture(t);
    f.succeeds('tests');
    const artifact = 'artifacts/readiness/tests.jsonl';
    if (change === 'tampered') f.write(artifact, '{}\n');
    else rmSync(path.join(f.root, artifact));
    const result = f.report();
    assert.equal(result.gates.tests, 'failed-or-stale');
    assert.equal(result.invariants[0].status, 'missing');
  });
}

test('readiness CLI reuses build/backend evidence after docs and test edits but invalidates relevant production inputs', (t) => {
  const f = fixture(t);
  f.manifest.automatedGates = ['build', 'backend'];
  f.saveLedger();
  f.succeeds('build');
  f.succeeds('backend');
  assert.deepEqual(f.report().gates, { build: 'passed', backend: 'passed' });
  const before = f.inventory();
  f.write('docs/notes.md', 'Documentation changed after build.\n');
  f.write('tests/fixture.test.ts', passingTest + '\n// Unit tests do not enter the build.\n');
  const after = f.inventory();
  assert.equal(after.inputDigests.build, before.inputDigests.build);
  assert.equal(after.inputDigests.backend, before.inputDigests.backend);
  assert.deepEqual(f.report().gates, { build: 'passed', backend: 'passed' });
  f.write('src/contract.ts', 'export const contractValue = 40;\n');
  assert.deepEqual(f.report().gates, { build: 'failed-or-stale', backend: 'failed-or-stale' });
});

test('readiness CLI invalidates build evidence when effective native, runtime or public configuration changes', (t) => {
  const f = fixture(t);
  f.manifest.automatedGates = ['build'];
  f.saveLedger();
  f.succeeds('build');
  assert.match(f.readJson('artifacts/readiness/build.json').environmentDigest, /^[a-f0-9]{64}$/);
  assert.equal(f.report().gates.build, 'passed');
  for (const [name, value] of [
    ['APP_VARIANT', 'a-different-variant'],
    ['GAUTE_ANDROID_VERSION_CODE', '9001'],
    ['GAUTE_ANDROID_ARCHITECTURES', 'different-fixture-architectures'],
    ['GAUTE_RUNTIME_VERSION', 'different-android-runtime'],
    ['GAUTE_IOS_RUNTIME_VERSION', 'different-ios-runtime'],
    ['GAUTE_EXTERNAL_SIGNING', 'different-signing-configuration'],
    ['GAUTE_INCLUDE_UPDATES', 'different-update-configuration'],
    ['EXPO_PUBLIC_CONVEX_URL', 'https://different-fixture.example'],
    ['EXPO_PUBLIC_PRIVACY_EMAIL', 'different-fixture@example.invalid'],
    ['EXPO_PUBLIC_PREVIEW', 'different-preview-configuration'],
    ['EXPO_NO_DOTENV', '1'],
    ['EXPO_NO_CLIENT_ENV_VARS', 'different-client-env-configuration'],
    ['EXPO_UNSAFE_DOTENV_KEYS', 'SOME_FIXTURE_FLAG'],
  ]) {
    assert.equal(
      f.report({ [name]: value }).gates.build,
      'failed-or-stale',
      'Changed effective configuration must invalidate build evidence: ' + name,
    );
  }
  assert.equal(
    f.report().gates.build,
    'passed',
    'Matching the original configuration retains evidence',
  );
  assert.equal(
    f.report({ EXPO_PUBLIC_POSTHOG_ENABLED: 'true' }).gates.build,
    'passed',
    'Fingerprint the actual forced-false child setting instead of the overridden parent value',
  );
});

test('readiness CLI binds ignored dotenv bytes in development and production modes and interpolated system inputs', (t) => {
  const f = fixture(t);
  f.manifest.automatedGates = ['build'];
  f.saveLedger();
  const files = {
    '.env.development.local': 'EXPO_PUBLIC_FIXTURE_ORIGIN=https://${FIXTURE_HOST}/development\n',
    '.env.production.local': 'EXPO_PUBLIC_FIXTURE_ORIGIN=https://${FIXTURE_HOST}/production\n',
  };
  for (const [file, contents] of Object.entries(files)) f.write(file, contents);
  const environment = { FIXTURE_HOST: 'original.example.invalid' };
  const before = f.inventory();
  f.succeeds('build', environment);
  assert.equal(f.report(environment).gates.build, 'passed');
  assert.equal(
    f.report({ FIXTURE_HOST: 'changed.example.invalid' }).gates.build,
    'failed-or-stale',
    'An unprefixed input used by dotenv interpolation changes the effective public configuration',
  );
  for (const control of [
    { __EXPO_ENV_LOADED: '[]' },
    { __EXPO_CONFIG_MODE: 'production' },
  ] as Record<string, string>[])
    assert.equal(
      f.report({ ...environment, ...control }).gates.build,
      'failed-or-stale',
      'Inherited Expo loader/config controls must not reuse a different mode result',
    );
  for (const [file, contents] of Object.entries(files)) {
    f.write(file, contents + '# Changed ignored dotenv bytes.\n');
    assert.equal(f.inventory().inputDigests.build, before.inputDigests.build);
    assert.equal(f.report(environment).gates.build, 'failed-or-stale', file);
    f.write(file, contents);
    assert.equal(f.report(environment).gates.build, 'passed');
  }
});

test('readiness CLI respects system-over-dotenv precedence when binding referenced configuration files', (t) => {
  const f = fixture(t);
  f.manifest.automatedGates = ['build'];
  f.saveLedger();
  f.write('.env.local', 'GOOGLE_SERVICES_JSON=.private/dotenv-google.json\n');
  f.write('.private/dotenv-google.json', 'Lower-priority configuration');
  f.write('.private/system-google.json', 'Effective system-selected configuration');
  const environment = { GOOGLE_SERVICES_JSON: '.private/system-google.json' };
  f.succeeds('build', environment);
  assert.equal(f.report(environment).gates.build, 'passed');
  f.write('.private/dotenv-google.json', 'Changed lower-priority configuration');
  assert.equal(
    f.report(environment).gates.build,
    'passed',
    'A reference overridden by the system environment is not an effective input',
  );
  f.write('.private/system-google.json', 'Changed effective system-selected configuration');
  assert.equal(f.report(environment).gates.build, 'failed-or-stale');
});

for (const variable of [
  'GOOGLE_SERVICES_JSON',
  'GAUTE_UPDATE_KEY',
  'GAUTE_PLAY_RELEASE_FILE',
  'GAUTE_PLAY_SERVICE_ACCOUNT_FILE',
]) {
  test(`readiness CLI binds ignored ${variable} contents without exposing them in evidence`, (t) => {
    const f = fixture(t);
    f.manifest.automatedGates = ['build'];
    f.saveLedger();
    const file = '.private/configuration-file';
    const original = 'INERT-PRIVATE-FIXTURE-MATERIAL-' + variable;
    f.write(file, original);
    const environment = {
      [variable]: file,
      GAUTE_PRIVATE_FIXTURE_VALUE: 'INERT-PRIVATE-ENVIRONMENT',
    };
    const before = f.inventory();
    const execution = f.succeeds('build', environment);
    assert.equal(f.report(environment).gates.build, 'passed');
    const proof = readFileSync(path.join(f.root, 'artifacts/readiness/build.json'), 'utf8');
    const report = readFileSync(path.join(f.root, 'artifacts/readiness/report.json'), 'utf8');
    for (const output of [execution.stdout, execution.stderr, proof, report]) {
      assert.ok(!output.includes(original), 'Private file bytes must not enter evidence or logs');
      assert.ok(
        !output.includes('INERT-PRIVATE-ENVIRONMENT'),
        'Private environment values must not enter evidence or logs',
      );
    }
    assert.equal(
      statSync(path.join(f.root, 'artifacts/readiness/environment-key')).mode & 0o777,
      0o600,
    );
    f.write(file, 'Different private configuration bytes');
    assert.equal(f.inventory().inputDigests.build, before.inputDigests.build);
    assert.equal(f.report(environment).gates.build, 'failed-or-stale');
    rmSync(path.join(f.root, file));
    assert.equal(f.report(environment).gates.build, 'failed-or-stale');
  });
}

for (const change of ['missing', 'wrong-length', 'rotated', 'unsafe-mode', 'symlink']) {
  test(`readiness CLI rejects a ${change} environment key without silently replacing it`, (t) => {
    const f = fixture(t);
    f.manifest.automatedGates = ['build'];
    f.saveLedger();
    f.succeeds('build');
    assert.equal(f.report().gates.build, 'passed');
    const key = path.join(f.root, 'artifacts/readiness/environment-key');
    if (change === 'missing') rmSync(key);
    else if (change === 'wrong-length') writeFileSync(key, 'invalid');
    else if (change === 'rotated') writeFileSync(key, Buffer.alloc(32, 7));
    else if (change === 'unsafe-mode') chmodSync(key, 0o644);
    else {
      rmSync(key);
      f.write('.private/foreign-key', '0'.repeat(32));
      symlinkSync(path.join(f.root, '.private/foreign-key'), key);
    }
    assert.equal(f.report().gates.build, 'failed-or-stale');
    if (change === 'missing') assert.equal(existsSync(key), false);
    else if (change === 'wrong-length') assert.equal(readFileSync(key, 'utf8'), 'invalid');
    else if (change === 'rotated') assert.deepEqual(readFileSync(key), Buffer.alloc(32, 7));
    else if (change === 'unsafe-mode') assert.equal(statSync(key).mode & 0o777, 0o644);
    else assert.equal(lstatSync(key).isSymbolicLink(), true);
    if (['wrong-length', 'unsafe-mode', 'symlink'].includes(change)) {
      const before = f.commands().length;
      assert.equal(f.run('build').status, 1);
      assert.equal(
        f.commands().length,
        before,
        'An invalid existing key must reject before build work',
      );
    }
  });
}

test('readiness CLI rejects ignored configuration changes while build work is executing', (t) => {
  const f = fixture(t);
  f.manifest.automatedGates = ['build'];
  f.saveLedger();
  f.write('.private/google.json', 'Initial private configuration');
  const before = f.inventory();
  const result = f.run('build', {
    GOOGLE_SERVICES_JSON: '.private/google.json',
    READINESS_FIXTURE_CHANGE_PRIVATE_DURING_RUN: 'yes',
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Inputs changed during verification/);
  assert.equal(f.inventory().inputDigests.build, before.inputDigests.build);
  assert.equal(f.readJson('artifacts/readiness/build.json').passed, false);
});

test('readiness CLI also invalidates test evidence when its effective environment changes', (t) => {
  const f = fixture(t);
  f.succeeds('tests');
  assert.equal(f.report().gates.tests, 'passed');
  assert.equal(
    f.report({ EXPO_PUBLIC_PREVIEW: 'different-test-context' }).gates.tests,
    'failed-or-stale',
  );
  assert.equal(f.report().gates.tests, 'passed');
});

for (const [kind, bundle] of [
  ['native export', 'artifacts/readiness/native/_expo/static/js/android/fixture.hbc'],
  ['server release', 'artifacts/gaute-release/server/hosted/index.mjs'],
  ['web release', 'artifacts/gaute-release/web/index.html'],
  ['native asset', 'artifacts/readiness/native/assets/fixture.png'],
]) {
  for (const change of ['tampered', 'missing']) {
    test(`readiness CLI rejects ${change} ${kind} bytes despite an unchanged build evidence manifest`, (t) => {
      const f = fixture(t);
      f.manifest.automatedGates = ['build'];
      f.saveLedger();
      f.succeeds('build');
      assert.equal(f.report().gates.build, 'passed');
      const manifestBefore = readFileSync(
        path.join(f.root, 'artifacts/readiness/build-artifacts.json'),
        'utf8',
      );
      assert.match(JSON.parse(manifestBefore).artifactIdentities[bundle], /^[a-f0-9]{64}$/);
      if (change === 'tampered') f.write(bundle, 'Different release artifact bytes');
      else rmSync(path.join(f.root, bundle));
      assert.equal(
        readFileSync(path.join(f.root, 'artifacts/readiness/build-artifacts.json'), 'utf8'),
        manifestBefore,
      );
      assert.equal(f.report().gates.build, 'failed-or-stale');
    });
  }
}

for (const [label, environment] of [
  ['remote backend', { CONVEX_SELF_HOSTED_URL: 'https://must-not-connect.example' }],
  ['credential-bearing URL', { CONVEX_SELF_HOSTED_URL: 'http://user:pass@127.0.0.1:43210' }],
  ['non-root backend URL', { CONVEX_SELF_HOSTED_URL: 'http://127.0.0.1:43210/path' }],
  ['missing admin key', { CONVEX_SELF_HOSTED_ADMIN_KEY: '' }],
  ['external integration URL', { CONVEX_INTEGRATION_URL: 'https://must-not-connect.example' }],
  ['different local integration port', { CONVEX_INTEGRATION_URL: 'http://127.0.0.1:3210' }],
] as [string, Record<string, string>][]) {
  test(`readiness CLI rejects ${label} before invoking external commands`, (t) => {
    const f = fixture(t);
    const result = f.run('integration', environment);
    assert.equal(result.status, 1);
    assert.equal(f.commands().length, 0, 'No npm/npx or restore helper may run first');
    assert.equal(f.readJson('artifacts/readiness/integration.json').passed, false);
  });
}

test('readiness CLI binds integration to the validated local target and cleans private restore files on failure and retry', (t) => {
  const f = fixture(t);
  f.manifest.automatedGates = ['integration'];
  f.saveLedger();
  const failed = f.run('integration', { READINESS_FIXTURE_FAIL_RESTORE: 'verify' });
  assert.equal(failed.status, 1);
  const firstCommands = f.commands();
  assert.ok(firstCommands.some((entry: any) => entry.restore === 'seed'));
  assert.ok(firstCommands.some((entry: any) => entry.restore === 'verify'));
  for (const entry of firstCommands.filter((entry: any) => entry.command)) {
    assert.equal(entry.integrationUrl, 'http://127.0.0.1:43210');
    assert.equal(entry.deployment, '');
    assert.equal(entry.deployKeyPresent, false);
  }
  for (const entry of firstCommands.filter((entry: any) => entry.restore)) {
    assert.equal(entry.directoryMode, 0o700);
    assert.equal(existsSync(entry.file), false, 'Failure must remove the private receipt');
    assert.equal(
      existsSync(path.dirname(entry.file)),
      false,
      'Failure must remove the private archive directory',
    );
  }
  assert.equal(f.readJson('artifacts/readiness/integration.json').passed, false);
  f.succeeds('integration');
  assert.equal(f.report().gates.integration, 'passed');
  assert.equal(
    readdirSync(path.join(f.root, 'artifacts/readiness')).filter((name) =>
      name.startsWith('restore-'),
    ).length,
    0,
  );
  const before = f.inventory();
  f.write(
    'tests/restore.integration.mjs',
    readFileSync(path.join(f.root, 'tests/restore.integration.mjs'), 'utf8') +
      '\n// Changed restore assertions.\n',
  );
  assert.notEqual(f.inventory().inputDigests.integration, before.inputDigests.integration);
  assert.equal(f.report().gates.integration, 'failed-or-stale');
});

for (const failure of ['seed', 'export', 'import']) {
  test(`readiness CLI removes private restore credentials when ${failure} fails`, (t) => {
    const f = fixture(t);
    const environment: Record<string, string> =
      failure === 'seed'
        ? { READINESS_FIXTURE_FAIL_RESTORE: failure }
        : { READINESS_FIXTURE_FAIL_COMMAND: failure };
    const result = f.run('integration', environment);
    assert.equal(result.status, 1);
    const seeded = f.commands().find((entry: any) => entry.restore === 'seed');
    assert.ok(seeded, 'The failure must occur after the private directory is created');
    assert.equal(existsSync(seeded.file), false);
    assert.equal(existsSync(path.dirname(seeded.file)), false);
    assert.equal(f.readJson('artifacts/readiness/integration.json').passed, false);
  });
}

test('readiness CLI rejects even documentation mutations while a phase is executing', (t) => {
  const f = fixture(t);
  const result = f.run('tests', { READINESS_FIXTURE_CHANGE_DURING_RUN: 'yes' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Inputs changed during verification/);
  assert.equal(f.readJson('artifacts/readiness/tests.json').passed, false);
});
