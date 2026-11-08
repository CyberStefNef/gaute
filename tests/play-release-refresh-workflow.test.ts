import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const workflow = readFileSync('.github/workflows/play-release-sync.yml', 'utf8');
const condition = workflow.match(/^    if: (.+)$/m)![1];

test('Play availability refresh accepts only trusted main runs and successful same-repository completions', () => {
  for (const event of ['workflow_dispatch', 'schedule', 'workflow_run']) {
    for (const ref of ['refs/heads/main', 'refs/heads/feature']) {
      for (const conclusion of ['success', 'failure', 'cancelled']) {
        for (const headBranch of ['main', 'feature']) {
          for (const headRepository of ['CyberStefNef/gaute', 'external/fork']) {
            assert.equal(
              runInNewContext(condition, {
                github: {
                  ref,
                  event_name: event,
                  repository: 'CyberStefNef/gaute',
                  event: {
                    workflow_run: {
                      conclusion,
                      head_branch: headBranch,
                      head_repository: { full_name: headRepository },
                    },
                  },
                },
              }),
              ref === 'refs/heads/main' &&
                (event !== 'workflow_run' ||
                  (conclusion === 'success' &&
                    headBranch === 'main' &&
                    headRepository === 'CyberStefNef/gaute')),
            );
          }
        }
      }
    }
  }
  assert.match(workflow, /cron: '\*\/30 \* \* \* \*'/);
  assert.match(workflow, /workflows: \[Validate and deploy\]/);
  assert.match(workflow, /types: \[completed\]/);
});

test('the refresh workflow stages only verified metadata and never builds or uploads an app', () => {
  assert.match(workflow, /ref: main\n/);
  assert.match(workflow, /persist-credentials: false/);
  assert.match(workflow, /node-version-file: \.node-version/);
  assert.match(readFileSync('.node-version', 'utf8'), /^24\./);
  for (const line of workflow.split('\n').filter((line) => line.includes('uses:')))
    assert.match(line, /@[a-f0-9]{40} /, 'Workflow actions must be pinned');
  assert.match(
    workflow,
    /PLAY_SERVICE_ACCOUNT_JSON: \$\{\{ secrets\.PLAY_SERVICE_ACCOUNT_JSON \}\}/,
  );
  assert.match(workflow, /play-release-state\.mjs collect/);
  assert.match(workflow, /play-release-state\.mjs parse "\$RUNNER_TEMP\/play-candidates\.json"/);
  assert.match(
    workflow,
    /sync-play-release\.mjs --candidates .* --output artifacts\/gaute-play-sync\/play-release\.json/,
  );
  assert.match(workflow, /ssh\.mjs upload --source artifacts\/gaute-play-sync\/play-release\.json/);
  assert.match(
    workflow,
    /flock --wait 60 \/var\/lib\/gaute\/deploy\.lock sudo -n \/usr\/local\/bin\/node \/opt\/gaute\/current\/scripts\/deploy\/play-release-state\.mjs activate /,
  );
  assert.doesNotMatch(
    workflow,
    /upload-google-play|expo |gradlew|assembleRelease|bundleRelease|eas-cli|sign-android-release|npm (?:ci|install|run)/,
  );
  assert.doesNotMatch(workflow, /\.apk|\.aab|GAUTE_UPDATE_KEY/);
});
