import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import {
  INTEGRATION_TEST_WORKFLOW_PATH,
  isAcceptedCiWorkflowEvent,
  TRUSTED_CI_WORKFLOW_PATHS,
} from '../ci-required-jobs.mjs';
import { collectJobsForMainValidation, latestMainValidationRuns } from '../ci.mjs';
import { validateCandidate } from '../policy.mjs';
import { sourceSha, validContext } from './fixtures.mjs';

const E2E_PATH = '.github/workflows/e2e-test.yml';
const MISSING = /Integration Test has no run on main for the exact release target SHA/;
const UNSUCCESSFUL = /newest Integration Test run on main did not complete successfully/;

function integrationRun(overrides = {}) {
  return {
    id: 5000,
    path: INTEGRATION_TEST_WORKFLOW_PATH,
    event: 'schedule',
    head_branch: 'main',
    head_sha: sourceSha,
    status: 'completed',
    conclusion: 'success',
    created_at: '2026-12-30T10:00:00Z',
    ...overrides,
  };
}

/** Select from raw run records and judge the result, as the release check does. */
function release(...runs) {
  const context = validContext();
  const others = context.ciRuns.filter((run) => run.path !== INTEGRATION_TEST_WORKFLOW_PATH);
  const all = [...others, ...runs];
  return validateCandidate({
    ...context,
    ciRuns: latestMainValidationRuns(sourceSha, all),
    ciJobs: collectJobsForMainValidation(sourceSha, all, (id) => {
      assert.ok(!runs.some((run) => run.id === id && run.path === E2E_PATH), 'E2E jobs were read');
      return context.ciJobs.filter((job) => job.workflow_run_id === id);
    }),
  });
}

function rejects(expected, ...runs) {
  const result = release(...runs);
  assert.equal(result.valid, false);
  assert.equal(result.publicationAllowed, false);
  // Everything else in the context is valid, so this must be the only blocker.
  assert.equal(result.errors.length, 1, result.errors.join('\n'));
  assert.match(result.errors[0], expected);
}

for (const event of ['schedule', 'workflow_dispatch']) {
  test(`a successful ${event} Integration Test on main at the exact commit passes`, () => {
    assert.deepEqual(release(integrationRun({ event })).errors, []);
  });
}

test('a missing Integration Test run blocks a release', () => {
  rejects(MISSING);
});

for (const conclusion of [
  'failure',
  'cancelled',
  'timed_out',
  'skipped',
  'neutral',
  'action_required',
  'startup_failure',
]) {
  test(`an Integration Test run that ended as ${conclusion} blocks a release`, () => {
    rejects(UNSUCCESSFUL, integrationRun({ conclusion }));
  });
}

for (const status of ['queued', 'waiting', 'pending', 'in_progress']) {
  test(`an Integration Test run that is still ${status} blocks a release`, () => {
    rejects(UNSUCCESSFUL, integrationRun({ status, conclusion: null }));
  });
}

test('an unfinished Integration Test run blocks a release whatever conclusion it carries', () => {
  rejects(UNSUCCESSFUL, integrationRun({ status: 'in_progress', conclusion: 'success' }));
});

for (const [name, overrides] of [
  ['another commit', { head_sha: 'b'.repeat(40) }],
  ['another branch', { head_branch: 'feature', event: 'workflow_dispatch' }],
  ['a pull request', { event: 'pull_request' }],
  ['a pull request whose branch is named main', { event: 'pull_request', head_branch: 'main' }],
  ['a push', { event: 'push' }],
]) {
  test(`an Integration Test run of ${name} is no evidence`, () => {
    rejects(MISSING, integrationRun(overrides));
    // The policy rejects the same record by itself, without relying on the earlier selection.
    const ciRuns = validContext().ciRuns.map((run) =>
      run.path === INTEGRATION_TEST_WORKFLOW_PATH ? integrationRun(overrides) : run,
    );
    assert.match(validateCandidate(validContext({ ciRuns })).errors.join(' '), UNSUCCESSFUL);
  });
}

test('an older success never hides a newer Integration Test run that did not succeed', () => {
  for (const [older, newer] of [
    ['schedule', 'workflow_dispatch'],
    ['workflow_dispatch', 'schedule'],
  ]) {
    const success = integrationRun({ event: older });
    for (const outcome of [
      { conclusion: 'failure' },
      { conclusion: 'cancelled' },
      { status: 'in_progress', conclusion: null },
      { status: 'queued', conclusion: null },
    ]) {
      const latest = integrationRun({
        id: 5001,
        event: newer,
        created_at: '2026-12-30T11:00:00Z',
        ...outcome,
      });
      rejects(UNSUCCESSFUL, success, latest);
      rejects(UNSUCCESSFUL, latest, success);
    }
  }
});

test('a newer Integration Test success replaces an older failure on the same commit', () => {
  const failure = integrationRun({ conclusion: 'failure' });
  const success = integrationRun({
    id: 5001,
    event: 'workflow_dispatch',
    created_at: '2026-12-30T11:00:00Z',
  });
  assert.deepEqual(release(failure, success).errors, []);
});

test('the release check reads no E2E Test run', () => {
  assert.equal(TRUSTED_CI_WORKFLOW_PATHS.includes(E2E_PATH), false);
  for (const event of ['schedule', 'workflow_dispatch', 'push', 'pull_request'])
    assert.equal(isAcceptedCiWorkflowEvent(E2E_PATH, event), false, event);

  for (const event of ['schedule', 'workflow_dispatch'])
    for (const conclusion of ['success', 'failure']) {
      const e2e = integrationRun({
        id: 6000,
        path: E2E_PATH,
        event,
        conclusion,
        created_at: '2026-12-30T12:00:00Z',
      });
      // It neither replaces the integration evidence nor blocks a valid candidate.
      rejects(MISSING, e2e);
      assert.deepEqual(release(integrationRun(), e2e).errors, []);
    }

  const sources = readdirSync('scripts/release')
    .filter((file) => file.endsWith('.mjs'))
    .map((file) => `scripts/release/${file}`);
  for (const file of [...sources, '.github/workflows/release.yml'])
    assert.doesNotMatch(readFileSync(file, 'utf8'), /e2e-test\.yml/, file);
});
