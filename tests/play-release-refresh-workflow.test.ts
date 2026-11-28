import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const workflow = readFileSync('.github/workflows/ci.yml', 'utf8');
const check = workflow.slice(workflow.indexOf('\n  check:\n'), workflow.indexOf('\n  deploy:\n'));
const refresh = check.slice(
  check.indexOf('      - name: Collect known Play candidates'),
  check.indexOf('      - name: Read verified Play testing release'),
);

test('every main run refreshes Play availability before reading it, with no separate workflow', () => {
  assert.ok(refresh.length > 0, 'The refresh must precede the Play record read in the check job');
  assert.equal(existsSync('.github/workflows/play-release-sync.yml'), false);
  const steps = refresh.match(/^ {6}- name: /gm)!.length;
  assert.equal(steps, 4);
  assert.equal(refresh.match(/^ {8}if: github\.ref == 'refs\/heads\/main'$/gm)?.length, steps);
  assert.doesNotMatch(workflow, /schedule:|workflow_run:/);
});

test('the refresh stages only verified metadata and never builds or uploads an app', () => {
  assert.match(readFileSync('.node-version', 'utf8'), /^24\./);
  for (const line of workflow.split('\n').filter((line) => line.includes('uses:')))
    assert.match(line, /@[a-f0-9]{40} /, 'Workflow actions must be pinned');
  assert.match(
    refresh,
    /PLAY_SERVICE_ACCOUNT_JSON: \$\{\{ secrets\.PLAY_SERVICE_ACCOUNT_JSON \}\}/,
  );
  assert.match(refresh, /play-release-state\.mjs collect/);
  assert.match(refresh, /play-release-state\.mjs parse "\$RUNNER_TEMP\/play-candidates\.json"/);
  assert.match(
    refresh,
    /sync-play-release\.mjs --candidates .* --output artifacts\/gaute-play-sync\/play-release\.json/,
  );
  assert.match(refresh, /ssh\.mjs upload --source artifacts\/gaute-play-sync\/play-release\.json/);
  assert.match(
    refresh,
    /flock --wait 60 \/var\/lib\/gaute\/deploy\.lock sudo -n \/usr\/local\/bin\/node \/opt\/gaute\/current\/scripts\/deploy\/play-release-state\.mjs activate /,
  );
  assert.doesNotMatch(
    refresh,
    /upload-google-play|expo |gradlew|assembleRelease|bundleRelease|eas-cli|sign-android-release|npm (?:ci|install|run)/,
  );
  assert.doesNotMatch(refresh, /\.apk|\.aab|GAUTE_UPDATE_KEY/);
});
