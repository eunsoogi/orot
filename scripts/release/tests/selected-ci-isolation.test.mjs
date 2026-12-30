import assert from 'node:assert/strict';
import test from 'node:test';
import { collectJobsForMainValidation, latestMainValidationRuns } from '../ci.mjs';
import { validateCandidate } from '../policy.mjs';
import { sourceSha, validContext } from './fixtures.mjs';

const integrationPath = '.github/workflows/integration-test.yml';
const selectedPath = '.github/workflows/e2e-selected.yml';

function diagnostic(conclusion) {
  return {
    id: 9999,
    path: selectedPath,
    event: 'workflow_dispatch',
    head_branch: 'main',
    head_sha: sourceSha,
    status: 'completed',
    conclusion,
    created_at: '2026-10-16T00:00:00Z',
  };
}

// Historical selected-workflow runs cannot replace the Integration Test run on main for the same SHA.
for (const conclusion of ['success', 'failure', 'skipped', 'cancelled']) {
  test(`selected ${conclusion} run cannot satisfy the Integration Test evidence`, () => {
    const context = validContext();
    const collect = (runs) =>
      collectJobsForMainValidation(sourceSha, runs, (id) => {
        assert.notEqual(id, 9999, 'Diagnostic jobs must never enter protected evidence');
        return context.ciJobs.filter((job) => job.workflow_run_id === id);
      });
    const combined = [...context.ciRuns, diagnostic(conclusion)];
    assert.equal(
      validateCandidate({
        ...context,
        ciRuns: latestMainValidationRuns(sourceSha, combined),
        ciJobs: collect(combined),
      }).valid,
      true,
    );
    const withoutIntegration = combined.filter((run) => run.path !== integrationPath);
    const missing = validateCandidate({
      ...context,
      ciRuns: latestMainValidationRuns(sourceSha, withoutIntegration),
      ciJobs: collect(withoutIntegration),
    });
    assert.equal(missing.valid, false);
    assert.match(
      missing.errors.join('\n'),
      /Integration Test has no run on main for the exact release target SHA/,
    );
  });
}

test('release rejects an Integration Test push run even if it claims every required job passed', () => {
  const context = validContext();
  const manual = context.ciRuns.map((run) =>
    run.path === integrationPath ? { ...run, event: 'push' } : run,
  );
  assert.equal(validateCandidate({ ...context, ciRuns: manual }).valid, false);
  assert.equal(
    latestMainValidationRuns(sourceSha, manual).some((run) => run.path === integrationPath),
    false,
  );
});

test('a candidate dispatch on a PR branch cannot become main release evidence', () => {
  const candidate = {
    id: 10001,
    path: integrationPath,
    event: 'workflow_dispatch',
    head_branch: 'eunsoogi/issue-216-validation-policy',
    head_sha: sourceSha,
    status: 'completed',
    conclusion: 'success',
    created_at: '2026-10-22T00:00:00Z',
  };

  assert.deepEqual(latestMainValidationRuns(sourceSha, [candidate]), []);
});
