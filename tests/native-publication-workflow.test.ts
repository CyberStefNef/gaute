import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { nativePublicationAllowed } from '../scripts/native-release-needed.mjs';

const workflow = readFileSync('.github/workflows/ci.yml', 'utf8');
const native = workflow.split('\n  native:\n')[1];
const jobCondition = native.match(/^    if: (.+)$/m)![1];
const published = { runtimeVersion: 'a'.repeat(40) };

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

test('every native build and publication step respects the serialized fresh decision', () => {
  const steps = native.split(/^      - /m).slice(1);
  const decision = steps.findIndex((step) => step.includes('id: native\n'));
  assert.ok(decision >= 0);
  const effects = steps.slice(decision + 1).filter((step) => !step.includes('if: always()\n'));
  assert.ok(effects.some((step) => step.includes('upload-google-play@')));
  assert.ok(effects.some((step) => step.includes('Activate native release\n')));
  for (const step of effects) {
    const condition = step.match(/^        if: (.+)$/m)?.[1];
    assert.ok(condition, 'Native step must be guarded: ' + step.split('\n')[0]);
    assert.equal(
      runInNewContext(condition, {
        steps: { native: { outputs: { publish: 'false' } } },
        vars: { PLAY_TESTING_ENABLED: 'true' },
        always: () => true,
      }),
      false,
      'A newly published matching runtime must stop this step: ' + step.split('\n')[0],
    );
  }
});
