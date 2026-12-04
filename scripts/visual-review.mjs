import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { rmSync, mkdirSync, readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createReviewServer, reviewAccess } from './visual-review-server.mjs';
import {
  buildGallery,
  candidateFingerprint,
  checkObservation,
  loadRegistry,
  outputPath,
  registerCapture,
} from './visual-review-lib.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [command = 'build', ...args] = process.argv.slice(2);
const run = promisify(execFile);
function option(name, fallback) {
  const i = args.indexOf('--' + name);
  return i < 0 ? fallback : args[i + 1];
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// Leading arguments are scenario IDs; several share one process and device
// session. Options follow them.
async function capture() {
  const firstOption = args.findIndex((arg) => arg.startsWith('--'));
  const ids = firstOption < 0 ? args : args.slice(0, firstOption),
    registry = loadRegistry(root);
  if (!ids.length) throw Error('Choose a scenario ID from review:gallery list.');
  if (ids.length > 1 && args.includes('--stay'))
    throw Error('--stay captures one prepared state; pass a single scenario ID.');
  const scenarios = ids.map((id) => {
    const scenario = registry.scenarios.find((s) => s.id === id);
    if (!scenario) throw Error('Choose a scenario ID from review:gallery list.');
    if (scenario.sensitive)
      throw Error(
        'This state contains an invitation or identity capability and is excluded from automatic publishing.',
      );
    return scenario;
  });
  const platform = option('platform', 'android'),
    locale = option('locale', 'en'),
    theme = option('theme', 'dark');
  if (locale !== 'en')
    throw Error(
      'Automated state markers currently support English. Add locale-specific markers before capturing another language.',
    );
  const serial = option('serial'),
    config = option('config'),
    session = option('session'),
    agent = option('agent');
  if (!serial || !config || !session || !agent || platform !== 'android')
    throw Error(
      'Use Android and pass --agent, --serial, --config and --session exactly as returned by T3 device_open.',
    );
  const settle = Number(option('settle-ms', '750'));
  if (!Number.isFinite(settle) || settle < 0 || settle > 5000)
    throw Error('settle-ms must be between 0 and 5000.');
  const flags = [
    '--platform',
    platform,
    '--serial',
    serial,
    '--config',
    config,
    '--session',
    session,
  ];
  const invoke = async (argv) =>
    (await run(agent, [...argv, ...flags], { cwd: root, timeout: 30000, maxBuffer: 2_000_000 }))
      .stdout;
  const captureOne = async (scenario) => {
    const id = scenario.id;
    const before = candidateFingerprint(root);
    if (!args.includes('--stay')) {
      const current = await invoke(['snapshot', '-i', '--force-full']);
      if (/\[button\] "(?:Close filters|Close|Close route|Cancel)"/.test(current))
        await invoke(['back']);
      if (scenario.route.includes('['))
        throw Error('Prepare this resource route on the device, then capture with --stay.');
      await invoke(['open', 'dev.stef.gaute.dev', 'gaute-dev://' + scenario.route]);
    }
    // Each snapshot already waits on the device, so poll again promptly.
    const deadline = Date.now() + 45000;
    let last;
    while (Date.now() < deadline) {
      try {
        const observed = await invoke(['snapshot', '--force-full']);
        checkObservation(scenario, observed);
        last = null;
        break;
      } catch (error) {
        last = error;
      }
      await sleep(300);
    }
    if (last)
      throw Error(
        'The requested state did not settle. Prepare its fixture and retry; no screenshot registered.',
      );
    const file = path.join(root, outputPath, 'capture-' + id + '.png');
    mkdirSync(path.dirname(file), { recursive: true });
    try {
      await sleep(settle);
      await invoke(['screenshot', file]);
      // Android's accessibility tree can briefly be incomplete after screencap.
      // Retry observation only; still reject a state that never matches again.
      for (let attempt = 0; attempt < 4; attempt++) {
        if (attempt) await sleep(500);
        try {
          checkObservation(scenario, await invoke(['snapshot', '--force-full']));
          break;
        } catch (error) {
          if (attempt === 3) throw error;
        }
      }
      if (candidateFingerprint(root) !== before)
        throw Error('Source changed during capture; screenshot not registered.');
      const record = registerCapture(root, scenario, file, {
        platform,
        locale,
        theme,
        sourceFingerprint: before,
        fixture: option('fixture', 'Synthetic visual-review actor'),
        observation: 'Required markers passed before and after screenshot.',
      });
      console.log(
        'Captured ' +
          id +
          ' · ' +
          record.width +
          '×' +
          record.height +
          ' · ' +
          record.sha256.slice(0, 12),
      );
    } finally {
      rmSync(file, { force: true });
    }
  };
  if (scenarios.length === 1) return captureOne(scenarios[0]);
  const failed = [];
  for (const scenario of scenarios) {
    try {
      await captureOne(scenario);
    } catch (error) {
      console.error(scenario.id + ': ' + error.message);
      failed.push(scenario.id);
      if (/Source changed/.test(error.message)) break;
    }
  }
  if (failed.length) throw Error('Not captured: ' + failed.join(' '));
}
try {
  if (command === 'list') {
    for (const s of loadRegistry(root).scenarios)
      console.log(
        `${s.id}\t${s.section} / ${s.screen} / ${s.state}${s.sensitive ? ' [private capability]' : ''}`,
      );
  } else if (command === 'feedback') {
    const file = path.join(root, 'var/visual-review/feedback.json');
    const data = existsSync(file)
      ? JSON.parse(readFileSync(file, 'utf8'))
      : { version: 1, entries: {} };
    console.log(JSON.stringify(data, null, 2));
  } else if (command === 'capture') await capture();
  else if (command === 'build' || command === 'serve') {
    const result = buildGallery(root);
    console.log(
      JSON.stringify({
        file: outputPath + '/index.html',
        states: result.scenarios,
        counts: result.counts,
        source: result.sourceFingerprint.slice(0, 12),
      }),
    );
    if (command === 'serve') {
      const port = Number(option('port', '8788'));
      if (!Number.isInteger(port) || port < 1024 || port > 65535)
        throw Error('Choose a port between 1024 and 65535.');
      // Review servers used to outlive their sessions; stop after a quiet period.
      const idleMinutes = Number(option('idle-minutes', '20'));
      if (!Number.isFinite(idleMinutes) || idleMinutes < 0)
        throw Error('idle-minutes must be 0 (never stop) or more.');
      const { token, base } = reviewAccess(root);
      const { server } = createReviewServer({ root, token });
      let lastRequest = Date.now();
      server.on('request', () => (lastRequest = Date.now()));
      const stop = () => {
        server.close();
        server.closeAllConnections();
      };
      if (idleMinutes > 0)
        setInterval(
          () => {
            if (Date.now() - lastRequest < idleMinutes * 60_000) return;
            console.log(`No requests for ${idleMinutes} min; stopping the review server.`);
            stop();
          },
          Math.min(30_000, idleMinutes * 60_000),
        ).unref();
      server.listen(port, '127.0.0.1', () =>
        console.log(
          'Visual review page: http://localhost:' +
            port +
            base +
            (idleMinutes > 0 ? ` (stops after ${idleMinutes} idle min)` : ''),
        ),
      );
      for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(signal, stop);
    }
  } else throw Error('Use build, list, capture, feedback or serve.');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
