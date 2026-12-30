import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { workflow } from './fixtures/ios-workflow.mjs';

const workflowDirectory = '.github/workflows';
const focusedPath = './.github/workflows/ios-focused.yml';

test('daily integration and manual main Full runs execute the serialized Keychain suite', () => {
  const full = workflow(`${workflowDirectory}/e2e-test.yml`);
  const daily = workflow(`${workflowDirectory}/integration-test.yml`);
  assert.deepEqual(Object.keys(full.on), ['workflow_dispatch']);
  assert.equal(daily.on.schedule.length, 1);
  assert.deepEqual(daily.jobs.authentication.with, full.jobs.authentication.with);
  assert.equal(daily.jobs.authentication.uses, focusedPath);
  assert.equal(full.on.workflow_dispatch.inputs.mode.default, 'full');
  assert.match(full.jobs.candidate.if, /workflow_dispatch.*candidate/);
  assert.match(full.jobs.selection.if, /inputs\.mode == 'full'/);
  assert.match(
    workflow(`${workflowDirectory}/ios-full-selection.yml`).jobs.selection.outputs.run_ios,
    /refs\/heads\/main/,
  );
  assert.equal(full.jobs.candidate.uses, './.github/workflows/ios-candidate.yml');
  assert.equal(
    workflow(`${workflowDirectory}/ios-candidate.yml`).jobs.execution.needs,
    'selection',
  );
  const selection = workflow('.github/actions/ios-e2e-selection/action.yml');
  assert.equal(selection.inputs?.candidate_pr_number, undefined);
  assert.equal(
    selection.runs.steps.some((step) => step.id === 'verify_candidate'),
    false,
  );
  assert.deepEqual(full.jobs.authentication.with, {
    profile: 'ios/core',
    scenario_file: 'apps/mobile/ios/OrotIntegrationTests/KeychainAuthenticationIntegrationTests.m',
    scenario_name: 'group/authentication',
  });
  assert.equal(full.jobs.authentication.uses, focusedPath);
  assert.equal(
    full.jobs.authentication.if,
    "${{ needs.selection.outputs.validation_tier == 'full' }}",
  );
  assert.deepEqual(full.jobs.authentication.needs, [
    'selection',
    'plan',
    'production_validation',
    'oauth_products',
    'oauth_execution',
    'debug_products',
    'release_products',
    'debug_execution',
    'release_execution',
  ]);
  assert.ok(full.jobs.completeness.needs.includes('authentication'));
  assert.ok(daily.jobs.completeness.needs.includes('authentication'));
  assert.equal(existsSync(`${workflowDirectory}/e2e-selected.yml`), false);

  const callers = readdirSync(workflowDirectory)
    .filter((name) => name.endsWith('.yml'))
    .flatMap((name) =>
      Object.entries(workflow(`${workflowDirectory}/${name}`).jobs)
        .filter(([, job]) => job.uses === focusedPath)
        .map(([job]) => [name, job]),
    );
  assert.deepEqual(callers, [
    ['e2e-test.yml', 'authentication'],
    ['integration-test.yml', 'authentication'],
    ['ios-candidate.yml', 'execution'],
  ]);
});

test('reusable focused execution has no pull request input or API permission', () => {
  const focused = workflow(`${workflowDirectory}/ios-focused.yml`);
  assert.deepEqual(Object.keys(focused.on), ['workflow_call']);
  assert.deepEqual(Object.keys(focused.on.workflow_call.inputs), [
    'profile',
    'scenario_file',
    'scenario_name',
    'candidate',
    'selection_artifact',
  ]);
  assert.deepEqual(focused.permissions, { contents: 'read' });
  assert.equal(focused.jobs.selection.uses, './.github/workflows/ios-focused-selection.yml');
  assert.equal(
    workflow(`${workflowDirectory}/ios-focused-selection.yml`).jobs.selection['runs-on'],
    'ubuntu-24.04',
  );
  assert.equal(focused.jobs.execution['timeout-minutes'], 20);
});
