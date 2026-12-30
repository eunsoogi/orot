import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import {
  PRODUCTION_CACHE_CONSUMER_WORKFLOWS,
  VERIFIED_NON_CONSUMER_WORKFLOWS,
} from '../ios-production-retention.mjs';
import { expandedActionSteps, workflow } from './fixtures/ios-workflow.mjs';
import { CLI_PATH, FAKE_TOKEN, REPO } from './fixtures/ios-production-retention.mjs';

test('CLI defaults safely to dry-run and rejects arbitrary delete flags', () => {
  const deniedDelete = spawnSync(process.execPath, [CLI_PATH, '--delete'], {
    encoding: 'utf8',
    env: { ...process.env, GITHUB_TOKEN: FAKE_TOKEN, GITHUB_REPOSITORY: REPO },
  });
  assert.equal(deniedDelete.status, 1);
  assert.match(deniedDelete.stderr, /safe default --dry-run/);
  assert.ok(!deniedDelete.stderr.includes(FAKE_TOKEN));

  const conflict = spawnSync(process.execPath, [CLI_PATH, '--dry-run', '--apply'], {
    encoding: 'utf8',
    env: { ...process.env, GITHUB_TOKEN: FAKE_TOKEN, GITHUB_REPOSITORY: REPO },
  });
  assert.equal(conflict.status, 1);
  assert.match(conflict.stderr, /Cannot combine/);

  const diag = spawnSync(process.execPath, [CLI_PATH, '--diagnostic-only'], {
    encoding: 'utf8',
    env: { ...process.env, GITHUB_TOKEN: '', GITHUB_REPOSITORY: REPO },
  });
  assert.equal(diag.status, 0);
  assert.match(diag.stdout, /mode=dry-run.*status=unavailable.*evict_count=0/);
});

test('static consumer audit matches every workflow and composite action in the repository', () => {
  const workflows = readdirSync('.github/workflows')
    .filter((name) => name.endsWith('.yml'))
    .map((name) => `.github/workflows/${name}`)
    .sort();
  const actions = readdirSync('.github/actions')
    .map((name) => `.github/actions/${name}/action.yml`)
    .sort();
  const workflowConsumers = workflows.filter((path) =>
    /orot-ios-production-v1|ios-production-validation/.test(readFileSync(path, 'utf8')),
  );
  const actionConsumers = actions.filter((path) =>
    /orot-ios-production-v1|ios-production-validation/.test(readFileSync(path, 'utf8')),
  );
  assert.deepEqual(workflowConsumers, [...PRODUCTION_CACHE_CONSUMER_WORKFLOWS].sort());
  assert.deepEqual(actionConsumers, ['.github/actions/ios-production-validation/action.yml']);
  const expectedNonConsumers = workflows.filter(
    (path) => !PRODUCTION_CACHE_CONSUMER_WORKFLOWS.includes(path),
  );
  assert.deepEqual([...VERIFIED_NON_CONSUMER_WORKFLOWS].sort(), expectedNonConsumers);
  for (const consumer of PRODUCTION_CACHE_CONSUMER_WORKFLOWS) {
    assert.ok(!VERIFIED_NON_CONSUMER_WORKFLOWS.includes(consumer));
  }
});

test('workflows grant minimal actions: write to production validation and gate apply to main', () => {
  const prod = workflow('.github/workflows/ios-production-validation.yml');
  const e2e = workflow('.github/workflows/e2e-test.yml');
  assert.deepEqual(prod.permissions, { contents: 'read' });
  assert.deepEqual(prod.jobs.defaults.permissions, { contents: 'read' });
  assert.deepEqual(prod.jobs.validation.permissions, { actions: 'write', contents: 'read' });
  assert.deepEqual(e2e.permissions, { contents: 'read' });
  assert.deepEqual(e2e.jobs.production_validation.permissions, {
    actions: 'write',
    contents: 'read',
  });
  const daily = workflow('.github/workflows/integration-test.yml');
  assert.deepEqual(daily.permissions, { contents: 'read' });
  assert.deepEqual(
    daily.jobs.production_validation.permissions,
    e2e.jobs.production_validation.permissions,
  );
  for (const [jobId, job] of [...Object.entries(e2e.jobs), ...Object.entries(daily.jobs)]) {
    if (jobId === 'production_validation') continue;
    assert.notEqual(job.permissions?.actions, 'write', `${jobId} must not request actions: write`);
  }
  const steps = expandedActionSteps('.github/actions/ios-production-validation/action.yml');
  const indexOf = (needle) => steps.findIndex((step) => step.run?.includes(needle));
  const buildIndex = indexOf('build-ios-simulator-app.sh build');
  const boundaryIndex = indexOf('verify-apple-model-product.mjs production');
  const receiptIndex = indexOf('ios-production-receipt.mjs write');
  const saveIndex = steps.findIndex((step) => step.id === 'production_cache_save');
  const retentionIndex = indexOf('ios-production-retention-cli.mjs "$mode" --diagnostic-only');
  assert.equal(steps[buildIndex].if, "steps.production_cache.outputs.app_reusable != 'true'");
  assert.equal(steps[boundaryIndex].if, undefined);
  assert.equal(steps[receiptIndex].if, undefined);
  assert.ok(saveIndex > receiptIndex && retentionIndex > saveIndex);
  assert.equal(steps[retentionIndex].if, 'always()');
  assert.match(steps[retentionIndex].run, /mode="--dry-run"/);
  assert.match(steps[retentionIndex].run, /GITHUB_REF:-.*refs\/heads\/main/);
  assert.match(steps[retentionIndex].run, /GITHUB_EVENT_NAME:-.*pull_request/);
  assert.match(steps[retentionIndex].run, /pull_request_target/);
  assert.match(steps[retentionIndex].run, /OROT_PRODUCTION_REPOSITORY_FORK:-.*!= "true"/);
  assert.match(steps[retentionIndex].run, /OROT_PRODUCTION_RECEIPT_OUTCOME:-.*== "success"/);
  assert.match(steps[retentionIndex].run, /OROT_PRODUCTION_CACHE_SAVE_OUTCOME:-.*== "success"/);
  assert.match(steps[retentionIndex].run, /run-command\.sh production-cache-retention/);
});
