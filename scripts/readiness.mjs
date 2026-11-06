import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { buildSync } from 'esbuild';
import { getEnvFiles, parseProjectEnv } from '@expo/env';

const root = process.cwd();
const directory = 'artifacts/readiness';
const manifestFile = 'docs/readiness-coverage.json';
const lifecycleFile = 'docs/readiness-lifecycle.json';
const json = (file) => JSON.parse(readFileSync(file, 'utf8'));
const save = (name, value) => {
  mkdirSync(directory, { recursive: true });
  writeFileSync(`${directory}/${name}.json`, JSON.stringify(value, null, 2) + '\n');
};
function files() {
  return [
    ...new Set(
      execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], {
        encoding: 'utf8',
      }).split('\0'),
    ),
  ]
    .filter((file) => file && existsSync(file))
    .sort();
}
function digest(inputs = files()) {
  const hash = createHash('sha256');
  for (const file of inputs)
    hash.update(file + '\0' + createHash('sha256').update(readFileSync(file)).digest('hex') + '\n');
  return hash.digest('hex');
}
function inputDigest(gate, productionInputs) {
  if (gate === 'static') return digest();
  const verification =
    gate === 'tests'
      ? files().filter((file) => file.startsWith('tests/'))
      : gate === 'integration'
        ? files().filter((file) => /^tests\/.*\.integration\.mjs$/.test(file))
        : [];
  return digest([...new Set([...productionInputs, ...verification])].sort());
}
function environmentDigest(gate, create = false) {
  if (!['build', 'tests'].includes(gate)) return null;
  const keyFile = directory + '/environment-key';
  if (!existsSync(keyFile)) {
    if (!create) return null;
    mkdirSync(directory, { recursive: true });
    try {
      writeFileSync(keyFile, randomBytes(32), { mode: 0o600, flag: 'wx' });
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
  const metadata = lstatSync(keyFile);
  if (!metadata.isFile() || (metadata.mode & 0o077) !== 0) {
    if (create) throw Error('The verification environment key must be a private regular file.');
    return null;
  }
  const key = readFileSync(keyFile);
  if (key.length !== 32) {
    if (create) throw Error('Invalid local verification environment key.');
    return null;
  }
  const hash = createHmac('sha256', key);
  const inherited = { ...process.env, EXPO_PUBLIC_POSTHOG_ENABLED: 'false' };
  const allowed = (name) =>
    /^(?:EXPO_|__EXPO_|GAUTE_)/.test(name) ||
    [
      'APP_VARIANT',
      'GOOGLE_SERVICES_JSON',
      'NODE_ENV',
      'BABEL_ENV',
      'EXPO_NO_DOTENV',
      'EXPO_NO_CLIENT_ENV_VARS',
      'CI',
      'GITHUB_RUN_NUMBER',
      'GITHUB_RUN_ATTEMPT',
    ].includes(name);
  const bindFile = (file) => {
    hash.update(file + '\0' + (existsSync(file) ? 'present\0' : 'absent\0'));
    if (existsSync(file)) hash.update(readFileSync(file));
    hash.update('\0');
  };
  // SDK 58 exports use production mode; config commands use development mode.
  // Both occur in release preparation. Use Expo's pinned parser and expansion
  // rules on copies, without loading private values into the parent process.
  for (const mode of [null, 'development', 'production']) {
    const systemEnv = mode ? { ...inherited, NODE_ENV: mode } : { ...inherited };
    const parsed =
      mode && !systemEnv.__EXPO_ENV_LOADED
        ? parseProjectEnv(root, { mode, systemEnv, silent: true }).env
        : {};
    const effective = { ...parsed, ...systemEnv };
    hash.update(
      JSON.stringify([
        mode,
        Object.keys(effective)
          .filter(allowed)
          .sort()
          .map((name) => [name, effective[name]]),
      ]),
    );
    if (mode) for (const file of getEnvFiles({ mode, silent: true })) bindFile(file);
    for (const name of [
      'GOOGLE_SERVICES_JSON',
      'GAUTE_UPDATE_KEY',
      'GAUTE_PLAY_RELEASE_FILE',
      'GAUTE_PLAY_SERVICE_ACCOUNT_FILE',
    ])
      if (effective[name]) bindFile(effective[name]);
  }
  return hash.digest('hex');
}
function entrypoints(inputs) {
  const result = [];
  for (const file of inputs.filter((file) => /\.[cm]?[jt]sx?$/.test(file))) {
    const text = readFileSync(file, 'utf8');
    if (file.startsWith('convex/')) {
      // Include aliases/re-exports. Utility exports deliberately overapproximate
      // the server's callable surface; this is inventory, not execution proof.
      const compiled = buildSync({
        entryPoints: [file],
        bundle: true,
        write: false,
        format: 'esm',
        platform: 'node',
        packages: 'external',
        metafile: true,
        logLevel: 'silent',
      });
      for (const output of Object.values(compiled.metafile.outputs))
        for (const name of output.exports) result.push(`${file}#export:${name}`);
    }
    if (file.startsWith('server/'))
      for (const m of text.matchAll(/\.(get|post|put|patch|delete|all)\(\s*['"]([^'"]+)['"]/g))
        result.push(`${file}#${m[1]}:${m[2]}`);
    if (file === 'src/lib/shared-queue.ts')
      for (const m of text.matchAll(/^  (?:async )?(\w+)\(/gm))
        if (m[1] !== 'constructor') result.push(`${file}#method:${m[1]}`);
  }
  return [...new Set(result)].sort();
}
function inventory() {
  const manifest = json(manifestFile);
  const all = files();
  const inputs = all.filter(
    (file) => !manifest.exclusions.some(({ pattern }) => new RegExp(pattern).test(file)),
  );
  const owned = new Map();
  const areaIds = new Set(),
    invariantIds = new Set();
  for (const area of manifest.areas) {
    if (!area.id || areaIds.has(area.id) || !area.limits || !area.invariants.length)
      throw Error('Incomplete area: ' + area.id);
    areaIds.add(area.id);
    for (const file of area.files) {
      if (owned.has(file)) throw Error('Multiple owners: ' + file);
      if (!inputs.includes(file)) throw Error('Stale or excluded inventory entry: ' + file);
      owned.set(file, area.id);
    }
    for (const invariant of area.invariants) {
      if (
        !invariant.id ||
        invariantIds.has(invariant.id) ||
        typeof invariant.required !== 'boolean'
      )
        throw Error('Invalid invariant: ' + invariant.id);
      invariantIds.add(invariant.id);
      for (const evidence of invariant.evidence ?? [])
        if (!existsSync(evidence.file) || !evidence.name || !evidence.kind)
          throw Error('Missing named evidence: ' + invariant.id);
    }
  }
  const missing = inputs.filter((file) => !owned.has(file));
  if (missing.length) throw Error('Unassigned production inputs:\n' + missing.join('\n'));
  const actual = entrypoints(inputs);
  if (JSON.stringify(actual) !== JSON.stringify(manifest.entrypoints))
    throw Error(
      'Executable entrypoint inventory changed. Review and update readiness-coverage.json.',
    );
  const lifecycle = json(lifecycleFile);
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
  if (
    lifecycle.boundaries.length !== boundaries.length ||
    new Set(lifecycle.boundaries).size !== boundaries.length ||
    lifecycle.boundaries.some((boundary) => !boundaries.includes(boundary))
  )
    throw Error('Unknown, missing or duplicate lifecycle boundary.');
  const actionIds = new Set();
  for (const action of lifecycle.actions) {
    if (
      !action.id ||
      actionIds.has(action.id) ||
      !action.sources.length ||
      action.sources.some((file) => !owned.has(file))
    )
      throw Error('Invalid action ownership: ' + action.id);
    actionIds.add(action.id);
    if (
      !Array.isArray(action.required) ||
      [
        ...action.required,
        ...Object.keys(action.evidence ?? {}),
        ...Object.keys(action.notApplicable ?? {}),
      ].some((boundary) => !boundaries.includes(boundary))
    )
      throw Error('Unknown or missing action boundary: ' + action.id);
    if (
      Object.keys(action.notApplicable ?? {}).some(
        (boundary) => action.evidence?.[boundary] || action.required.includes(boundary),
      )
    )
      throw Error('Contradictory action boundary: ' + action.id);
    for (const reason of Object.values(action.notApplicable ?? {}))
      if (typeof reason !== 'string' || reason.trim().length < 12)
        throw Error('Unexplained N/A: ' + action.id);
    for (const evidence of Object.values(action.evidence ?? {}).flat())
      if (!existsSync(evidence.file) || !evidence.name)
        throw Error('Missing action evidence: ' + action.id);
  }
  return { manifest, lifecycle, inputs, sourceDigest: digest() };
}
function command(args) {
  const result = spawnSync(args[0], args.slice(1), {
    stdio: 'inherit',
    env: { ...process.env, EXPO_PUBLIC_POSTHOG_ENABLED: 'false' },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw Error(args.join(' ') + ' failed: ' + result.status);
}
function localBackend() {
  const url = new URL(process.env.CONVEX_SELF_HOSTED_URL || '');
  if (
    url.protocol !== 'http:' ||
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash ||
    !process.env.CONVEX_SELF_HOSTED_ADMIN_KEY
  )
    throw Error(
      'An explicitly configured loopback Convex backend and local admin key are required.',
    );
  if (
    process.env.CONVEX_INTEGRATION_URL &&
    new URL(process.env.CONVEX_INTEGRATION_URL).href !== url.href
  )
    throw Error(
      'CONVEX_INTEGRATION_URL must match the isolated self-hosted backend before any request.',
    );
  process.env.CONVEX_INTEGRATION_URL = url.origin;
  // A developer's deployment selection must not override the disposable target.
  process.env.CONVEX_DEPLOYMENT = '';
  process.env.CONVEX_DEPLOY_KEY = '';
}
function record(gate, run) {
  const before = inventory();
  const phaseDigest = inputDigest(gate, before.inputs);
  const startedAt = new Date().toISOString();
  let contextDigest;
  try {
    contextDigest = environmentDigest(gate, true);
    const details = run();
    if (digest() !== before.sourceDigest || environmentDigest(gate) !== contextDigest)
      throw Error('Inputs changed during verification; rerun on a frozen tree.');
    save(gate, {
      gate,
      passed: true,
      sourceDigest: before.sourceDigest,
      inputDigest: phaseDigest,
      environmentDigest: contextDigest,
      startedAt,
      completedAt: new Date().toISOString(),
      node: process.version,
      platform: process.platform,
      environment: Object.fromEntries(
        [
          'APP_VARIANT',
          'GAUTE_RUNTIME_VERSION',
          'GAUTE_IOS_RUNTIME_VERSION',
          'GAUTE_ANDROID_ARCHITECTURES',
          'CI',
        ].map((name) => [name, process.env[name] ?? null]),
      ),
      details,
    });
  } catch (error) {
    save(gate, {
      gate,
      passed: false,
      sourceDigest: before.sourceDigest,
      inputDigest: phaseDigest,
      environmentDigest: contextDigest,
      startedAt,
      error: String(error),
    });
    throw error;
  }
}
function tests() {
  command(['npm', 'run', 'data:assemble']);
  const testFiles = files().filter((file) => /^tests\/.*\.test\.ts$/.test(file));
  mkdirSync(directory, { recursive: true });
  command([
    process.execPath,
    '--import',
    'tsx',
    '--experimental-test-coverage',
    ...['src/**', 'server/**', 'convex/**', 'packages/**', 'modules/**', 'scripts/**'].map(
      (glob) => '--test-coverage-include=' + glob,
    ),
    '--test-coverage-exclude=convex/_generated/**',
    '--test-reporter=spec',
    '--test-reporter-destination=' + directory + '/tests.log',
    '--test-reporter=lcov',
    '--test-reporter-destination=' + directory + '/coverage.lcov',
    '--test-reporter=./scripts/readiness-events.mjs',
    '--test-reporter-destination=' + directory + '/tests.jsonl',
    '--test',
    ...testFiles,
  ]);
  const events = readFileSync(directory + '/tests.jsonl', 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  const summary = events.findLast((event) => event.type === 'test:summary');
  if (
    summary?.success !== true ||
    !summary.counts.tests ||
    ['failed', 'cancelled', 'skipped', 'todo'].some((key) => summary.counts[key] !== 0)
  )
    throw Error('Missing, failing, cancelled, skipped or TODO test evidence.');
  console.log(JSON.stringify(summary));
  return {
    summary,
    artifacts: hashes([
      directory + '/tests.jsonl',
      directory + '/coverage.lcov',
      directory + '/tests.log',
    ]),
  };
}
function hashes(paths) {
  return Object.fromEntries(
    paths.map((file) => [file, createHash('sha256').update(readFileSync(file)).digest('hex')]),
  );
}
function buildEvidence(nativeDirectory) {
  const outputs = [
    'artifacts/gaute-release/SHA256SUMS',
    'artifacts/gaute-release/release.json',
    nativeDirectory + '/metadata.json',
  ];
  const visit = (folder) => {
    if (!existsSync(folder)) return;
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const file = folder + '/' + entry.name;
      if (entry.isDirectory()) visit(file);
      else outputs.push(file);
    }
  };
  visit('artifacts/gaute-release');
  visit(nativeDirectory);
  if (
    !outputs.some(
      (file) =>
        file.startsWith(nativeDirectory + '/_expo/static/js/android/') && /\.(hbc|js)$/.test(file),
    ) ||
    !outputs.some(
      (file) =>
        file.startsWith(nativeDirectory + '/_expo/static/js/ios/') && /\.(hbc|js)$/.test(file),
    )
  )
    throw Error('Both Android and iOS JavaScript exports are required.');
  const artifactIdentities = hashes([...new Set(outputs)].sort());
  save('build-artifacts', { kind: 'javascript-exports-not-native-binaries', artifactIdentities });
  return {
    kind: 'web-server-and-javascript-exports',
    nativeBinary: false,
    artifactIdentities,
    artifacts: hashes([directory + '/build-artifacts.json']),
  };
}
function observedCoverage() {
  const file = directory + '/coverage.lcov';
  if (!existsSync(file)) return {};
  const result = {};
  for (const record of readFileSync(file, 'utf8').split('end_of_record')) {
    const fields = record.trim().split('\n');
    const source = fields.find((line) => line.startsWith('SF:'))?.slice(3);
    if (!source) continue;
    const value = (key) =>
      Number(fields.find((line) => line.startsWith(key + ':'))?.slice(key.length + 1) ?? 0);
    result[path.isAbsolute(source) ? path.relative(root, source) : source] = {
      lines: value('LF'),
      hitLines: value('LH'),
      branches: value('BRF'),
      hitBranches: value('BRH'),
      functions: value('FNF'),
      hitFunctions: value('FNH'),
    };
  }
  return result;
}
function report() {
  const { manifest, lifecycle, inputs, sourceDigest } = inventory();
  const gates = Object.fromEntries(
    manifest.automatedGates.map((gate) => {
      const file = `${directory}/${gate}.json`;
      const proof = existsSync(file) ? json(file) : undefined;
      const recordedArtifacts = proof?.details?.artifacts;
      const complete =
        proof?.gate === gate &&
        typeof proof.completedAt === 'string' &&
        (!['tests', 'build'].includes(gate) ||
          (typeof proof.environmentDigest === 'string' &&
            /^[a-f0-9]{64}$/.test(proof.environmentDigest))) &&
        (gate !== 'tests' ||
          (proof.details?.summary?.success === true &&
            proof.details.summary.counts?.tests > 0 &&
            ['failed', 'cancelled', 'skipped', 'todo'].every(
              (key) => proof.details.summary.counts[key] === 0,
            ) &&
            ['tests.jsonl', 'coverage.lcov', 'tests.log'].every(
              (name) => recordedArtifacts?.[directory + '/' + name],
            ))) &&
        (gate !== 'build' ||
          (recordedArtifacts?.[directory + '/build-artifacts.json'] &&
            Object.keys(proof.details?.artifactIdentities ?? {}).length >= 5));
      const artifactsMatch = Object.entries({
        ...recordedArtifacts,
        ...(gate === 'build' ? proof?.details?.artifactIdentities : {}),
      }).every(([file, hash]) => existsSync(file) && hashes([file])[file] === hash);
      return [
        gate,
        complete &&
        proof?.passed === true &&
        proof.inputDigest === inputDigest(gate, inputs) &&
        proof.environmentDigest === environmentDigest(gate) &&
        artifactsMatch
          ? 'passed'
          : proof
            ? 'failed-or-stale'
            : 'missing',
      ];
    }),
  );
  const eventsFile = directory + '/tests.jsonl';
  const passed =
    gates.tests === 'passed' && existsSync(eventsFile)
      ? readFileSync(eventsFile, 'utf8')
          .trim()
          .split('\n')
          .map((line) => JSON.parse(line))
          .filter(
            (event) =>
              event.type === 'test:pass' &&
              event.kind === 'test' &&
              event.file &&
              !event.skip &&
              !event.todo,
          )
      : [];
  const matches = (proof) =>
    passed.some(
      (event) =>
        path.relative(root, event.file || '') === proof.file &&
        new RegExp(proof.name).test(event.name),
    );
  const invariants = manifest.areas.flatMap((area) =>
    area.invariants.map((invariant) => ({
      area: area.id,
      id: invariant.id,
      required: invariant.required,
      status:
        invariant.evidence?.length && invariant.evidence.every(matches) ? 'passed' : 'missing',
      kind: invariant.evidence?.map((item) => item.kind) ?? [],
    })),
  );
  const cells = lifecycle.actions.flatMap((action) =>
    lifecycle.boundaries.map((boundary) => ({
      action: action.id,
      boundary,
      status: action.notApplicable?.[boundary]
        ? 'not-applicable'
        : action.evidence?.[boundary]?.length && action.evidence[boundary].every(matches)
          ? 'passed'
          : 'uncovered',
      required: action.required?.includes(boundary) ?? false,
    })),
  );
  const coverage = gates.tests === 'passed' ? observedCoverage() : {};
  const unobservedCode = inputs.filter((file) => /\.[cm]?[jt]sx?$/.test(file) && !coverage[file]);
  const requiredEvidencePassed =
    Object.values(gates).every((status) => status === 'passed') &&
    invariants.every((item) => !item.required || item.status === 'passed') &&
    cells.every((item) => !item.required || item.status !== 'uncovered');
  const reviewsDirectory = directory + '/reviews';
  const reviews = existsSync(reviewsDirectory)
    ? readdirSync(reviewsDirectory)
        .filter((file) => file.endsWith('.json'))
        .map((file) => json(reviewsDirectory + '/' + file))
        .filter(
          (review) =>
            review.sourceDigest === sourceDigest &&
            review.reviewer &&
            review.reviewedAt &&
            ['behavioral-contract', 'evidence-audit'].includes(review.approach) &&
            Array.isArray(review.unresolvedFindings),
        )
    : [];
  const reviewClosure =
    reviews.every((review) => review.unresolvedFindings.length === 0) &&
    ['behavioral-contract', 'evidence-audit'].every((approach) =>
      reviews.some((review) => review.approach === approach),
    ) &&
    new Set(reviews.map((review) => review.reviewer)).size >= 2;
  const automatedPassed = requiredEvidencePassed && reviewClosure;
  const result = {
    sourceDigest,
    generatedAt: new Date().toISOString(),
    inventoryInputs: inputs.length,
    automatedPassed,
    requiredEvidencePassed,
    listedEvidenceComplete:
      cells.every((cell) => cell.status !== 'uncovered') && unobservedCode.length === 0,
    releaseReady: false,
    reviewClosure,
    reviews,
    gates,
    invariants,
    lifecycle: cells,
    observedV8Coverage: coverage,
    unobservedCode,
    externalAcceptance: manifest.externalAcceptance.map((gate) => ({
      ...gate,
      status: 'unverified',
    })),
    limitations: [
      'File ownership is an inventory, not execution coverage.',
      'V8 reports only observed modules; absence is explicitly unobserved.',
      'tsx transformations and custom VM harnesses limit source/branch attribution.',
      'Recorded test outcomes prove their assertions, not every path or platform.',
      'Listed-evidence completeness covers the declared matrix and module presence, not every branch.',
      'External acceptance has no automatic pass or acknowledgement-based waiver.',
    ],
  };
  save('report', result);
  console.log(
    JSON.stringify(
      {
        ...result,
        invariants: invariants.filter((item) => item.status !== 'passed'),
        lifecycle: {
          total: cells.length,
          passed: cells.filter((cell) => cell.status === 'passed').length,
          uncovered: cells.filter((cell) => cell.status === 'uncovered').length,
          requiredUncovered: cells.filter((cell) => cell.required && cell.status === 'uncovered')
            .length,
          actionsWithRequiredGaps: new Set(
            cells
              .filter((cell) => cell.required && cell.status === 'uncovered')
              .map((cell) => cell.action),
          ).size,
        },
        observedV8Coverage: { files: Object.keys(coverage).length },
        unobservedCode: unobservedCode.length,
      },
      null,
      2,
    ),
  );
  if (!process.argv.includes('--report-only')) process.exitCode = 1;
}

try {
  const mode = process.argv[2];
  if (mode === 'inventory') {
    const { inputs, sourceDigest } = inventory();
    console.log(
      JSON.stringify({
        inventoryInputs: inputs.length,
        sourceDigest,
        inputDigests: Object.fromEntries(
          ['static', 'tests', 'backend', 'build', 'integration'].map((gate) => [
            gate,
            inputDigest(gate, inputs),
          ]),
        ),
        note: 'Ownership/reference check only; see readiness report for missing verification.',
      }),
    );
  } else if (mode === 'static')
    record('static', () => {
      for (const name of ['lint', 'format:check', 'typecheck', 'check:unused', 'check:review-map'])
        command(['npm', 'run', name]);
    });
  else if (mode === 'tests') record('tests', tests);
  else if (mode === 'build')
    record('build', () => {
      command(['npm', 'run', 'build']);
      command([
        'npx',
        'expo',
        'export',
        '--platform',
        'android',
        '--platform',
        'ios',
        '--max-workers',
        '2',
        '--output-dir',
        directory + '/native',
      ]);
      return buildEvidence(directory + '/native');
    });
  else if (mode === 'build-signed')
    record('build', () => {
      command(['npm', 'run', 'build:web', '--', '--native']);
      command(['npm', 'run', 'update:publish', '--', '--skip-export']);
      command(['npm', 'run', 'build', '--', '--skip-web']);
      return buildEvidence('dist-update');
    });
  else if (mode === 'backend')
    record('backend', () => {
      localBackend();
      // Disposable guest authentication for the isolated integration backend.
      const site = new URL(process.env.CONVEX_INTEGRATION_SITE_URL || 'http://127.0.0.1:3211');
      const key = () => randomBytes(32).toString('base64');
      for (const [name, value] of Object.entries({
        BETTER_AUTH_SECRET: key(),
        GAUTE_SOCIAL_WEB_ORIGIN: site.origin,
        GAUTE_PRIVATE_DATA_KEYS: JSON.stringify({ active: 'ci', keys: { ci: key() } }),
        GAUTE_AUTH_RATE_LIMIT: '0',
      }))
        command(['npx', 'convex', 'env', 'set', name, value]);
      command(['npx', 'convex', 'deploy', '--yes', '--typecheck', 'disable']);
    });
  else if (mode === 'integration')
    record('integration', () => {
      localBackend();
      mkdirSync(directory, { recursive: true });
      command(['npm', 'run', 'test:integration']);
      const temporary = mkdtempSync(directory + '/restore-');
      chmodSync(temporary, 0o700);
      const fixture = temporary + '/fixture.json',
        archive = temporary + '/database.zip';
      try {
        command([process.execPath, 'tests/restore.integration.mjs', 'seed', fixture]);
        command(['npx', 'convex', 'export', '--path', archive, '--include-file-storage']);
        command(['npx', 'convex', 'import', '--yes', '--replace-all', archive]);
        command([process.execPath, 'tests/restore.integration.mjs', 'verify', fixture]);
      } finally {
        rmSync(temporary, { recursive: true, force: true });
      }
    });
  else if (mode === 'report') report();
  else
    throw Error(
      'Use inventory, static, tests, build, build-signed, backend, integration or report.',
    );
} catch (error) {
  console.error(String(error));
  process.exitCode = 1;
}
