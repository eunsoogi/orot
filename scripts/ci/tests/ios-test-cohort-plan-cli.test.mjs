import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

function run(t, cohorts, oauth) {
  const directory = mkdtempSync(join(tmpdir(), 'orot-cohort-plan-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const output = join(directory, 'outputs');
  writeFileSync(output, '');
  const result = spawnSync(process.execPath, ['scripts/ci/ios-test-cohort-plan-cli.mjs'], {
    encoding: 'utf8',
    env: {
      ...process.env,
      GITHUB_OUTPUT: output,
      OROT_IOS_TEST_COHORTS: JSON.stringify(cohorts),
      OROT_IOS_OAUTH_TESTS: String(oauth),
    },
  });
  assert.equal(result.status, 0, result.stderr);
  return {
    plan: JSON.parse(result.stdout),
    outputs: Object.fromEntries(
      readFileSync(output, 'utf8')
        .trim()
        .split('\n')
        .map((line) => {
          const index = line.indexOf('=');
          return [line.slice(0, index), line.slice(index + 1)];
        }),
    ),
  };
}

test('the plan CLI emits only selected profile cohorts and their explicit exclusions', (t) => {
  const { plan, outputs } = run(t, ['backup'], false);

  assert.deepEqual(plan.selectedCohorts, ['backup']);
  assert.deepEqual(plan.notSelectedCohorts, [
    'core-integration',
    'core-ui',
    'recording-evidence',
    'persistence',
    'encounter-review-persistence',
    'isolation',
    'local-model',
    'navigation-features',
    'navigation-routes',
    'navigation-accessibility',
    'navigation-responsiveness',
    'navigation-imports',
    'recordings-controls',
    'recordings-review',
    'recordings-playback',
    'questions-review',
    'questions-conversation',
    'questions-accessibility',
    'questions-summary',
    'questions-literature',
    'calendar-consent',
    'calendar-appointments',
    'provider',
    'health-observations',
    'health-recovery',
    'microphone',
    'selection',
    'speech',
  ]);
  assert.equal(plan.scheduledTestObservations, 5);
  assert.equal(plan.oauthRequired, false);
  assert.deepEqual(JSON.parse(outputs.selected_cohorts), ['backup']);
  assert.deepEqual(JSON.parse(outputs.release_cohorts), ['backup']);
  assert.deepEqual(JSON.parse(outputs.debug_cohorts), []);
  assert.equal(outputs.has_debug, 'false');
  assert.equal(outputs.has_release, 'true');
  assert.equal(outputs.oauth_required, 'false');
});

test('a full plan schedules every registered hosted case and OAuth when selected', (t) => {
  const cohorts = [
    'core-integration',
    'core-ui',
    'recording-evidence',
    'persistence',
    'encounter-review-persistence',
    'isolation',
    'backup',
    'local-model',
    'navigation-features',
    'navigation-routes',
    'navigation-accessibility',
    'navigation-responsiveness',
    'navigation-imports',
    'recordings-controls',
    'recordings-review',
    'recordings-playback',
    'questions-review',
    'questions-conversation',
    'questions-accessibility',
    'questions-summary',
    'questions-literature',
    'calendar-consent',
    'calendar-appointments',
    'provider',
    'health-observations',
    'health-recovery',
    'microphone',
    'selection',
    'speech',
  ];
  const { plan, outputs } = run(t, cohorts, true);

  assert.equal(plan.selectedCohorts.length, 29);
  assert.equal(plan.notSelectedCohorts.length, 0);
  assert.equal(plan.uniqueTestCases, 338);
  assert.equal(plan.scheduledTestObservations, 338);
  assert.equal(plan.oauthRequired, true);
  assert.equal(JSON.parse(outputs.not_selected_cohorts).length, 0);
  assert.equal(JSON.parse(outputs.debug_cohorts).length, 5);
  assert.equal(JSON.parse(outputs.release_cohorts).length, 24);
  assert.equal(outputs.has_debug, 'true');
  assert.equal(outputs.has_release, 'true');
  assert.equal(outputs.oauth_required, 'true');
});
