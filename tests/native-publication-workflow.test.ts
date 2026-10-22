import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runInNewContext } from 'node:vm';
import {
  nativePublicationAllowed,
  publishedNativeFromOutput,
} from '../scripts/native-release-needed.mjs';

const workflow = readFileSync('.github/workflows/ci.yml', 'utf8');
const native = workflow.split('\n  native:\n')[1];
const jobCondition = native.match(/^    if: (.+)$/m)![1];
const published = {
  packageName: 'dev.stef.gaute',
  track: 'alpha',
  versionCode: 1051,
  runtimeVersion: 'a'.repeat(40),
  buildFingerprint: 'a'.repeat(40),
};

test('the actual native job cannot run on pushes or default manual deployments', () => {
  assert.match(workflow, /build_native:\n(?:[^\n]*\n)*?        default: false\n/);
  for (const event of ['push', 'pull_request', 'workflow_dispatch']) {
    for (const ref of ['refs/heads/main', 'refs/heads/feature']) {
      for (const explicit of [undefined, false, true]) {
        for (const runtime of [published.runtimeVersion, 'b'.repeat(40)]) {
          const publish = nativePublicationAllowed(
            runtime,
            published,
            event,
            String(explicit ?? false),
          );
          const context = {
            github: { event_name: event, ref },
            inputs: { build_native: explicit },
            needs: { check: { outputs: { native_publish: String(publish) } } },
          };
          assert.equal(
            runInNewContext(jobCondition, context),
            event === 'workflow_dispatch' &&
              ref === 'refs/heads/main' &&
              explicit === true &&
              runtime !== published.runtimeVersion,
          );
          // Even a mistaken upstream permission must not bypass job-level opt-in.
          if (event !== 'workflow_dispatch' || explicit !== true)
            assert.equal(
              runInNewContext(jobCondition, {
                ...context,
                needs: { check: { outputs: { native_publish: 'true' } } },
              }),
              false,
            );
        }
      }
    }
  }
});

test('release automation has one Play bundle channel and no standalone APK publication', () => {
  assert.doesNotMatch(native, /assembleRelease|gaute\.apk|ANDROID_SIGNING_KEY|install-native\.sh/);
  assert.match(native, /:app:bundleRelease/);
  assert.match(native, /releaseFiles: artifacts\/gaute-play\/gaute\.aab/);
  assert.match(native, /Register uploaded Play candidate/);
  assert.match(
    native,
    /flock -w 60 \/var\/lib\/gaute\/deploy\.lock sudo -n \/usr\/local\/bin\/node \/opt\/gaute\/current\/scripts\/deploy\/play-release-state\.mjs register /,
  );
  assert.doesNotMatch(workflow, /native-current|GAUTE_APK_FILE|GAUTE_FORCE_NATIVE/);
});

test('both CI reads transport pretty Play records and pending candidates as single JSON lines', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'gaute-play-ssh-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const fingerprint = 'b'.repeat(40);
  const pending = {
    ...published,
    versionCode: 1052,
    runtimeVersion: fingerprint,
    buildFingerprint: fingerprint,
  };
  const candidate = path.join(root, 'play-candidates', fingerprint + '.json');
  mkdirSync(path.dirname(candidate));
  writeFileSync(path.join(root, 'play-release.json'), JSON.stringify(published, null, 2));
  const scripts = [
    ...workflow.matchAll(
      /            \/usr\/local\/bin\/node - "[^\n]+" <<'NODE'\n([\s\S]*?)            NODE/g,
    ),
  ];
  assert.equal(scripts.length, 2, 'Preflight and serialized release checks must both be exercised');
  for (const [, source] of scripts) {
    const run = () =>
      spawnSync(process.execPath, ['-', fingerprint], {
        encoding: 'utf8',
        input: source.replace(/^ {12}/gm, '').replaceAll('/var/lib/gaute', root),
      });
    writeFileSync(candidate, JSON.stringify(pending, null, 2));
    const result = run();
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim().split('\n').length, 2);
    assert.deepEqual(publishedNativeFromOutput(result.stdout + '\nSSH status footer'), published);
    const emitted = JSON.parse(result.stdout.split('\n')[1].slice('GAUTE_PLAY_CANDIDATE='.length));
    assert.deepEqual(emitted, pending);
    assert.equal(
      nativePublicationAllowed(fingerprint, published, 'workflow_dispatch', 'true', emitted),
      false,
    );
    rmSync(candidate);
    const empty = run();
    assert.equal(empty.status, 0, empty.stderr);
    assert.match(empty.stdout, /GAUTE_PLAY_CANDIDATE=null\n$/);
  }
});

test('every native build and publication step respects the serialized fresh decision', () => {
  const steps = native.split(/^      - /m).slice(1);
  const decision = steps.findIndex((step) => step.includes('id: native\n'));
  assert.ok(decision >= 0);
  const effects = steps.slice(decision + 1).filter((step) => !step.includes('if: always()\n'));
  assert.ok(effects.some((step) => step.includes('upload-google-play@')));
  assert.ok(effects.some((step) => step.includes('Register uploaded Play candidate\n')));
  for (const step of effects) {
    const condition = step.match(/^        if: (.+)$/m)?.[1];
    assert.ok(condition, 'Native step must be guarded: ' + step.split('\n')[0]);
    assert.equal(
      runInNewContext(condition, {
        steps: { native: { outputs: { publish: 'false' } } },
        always: () => true,
      }),
      false,
      'A newly published matching runtime must stop this step: ' + step.split('\n')[0],
    );
  }
});
