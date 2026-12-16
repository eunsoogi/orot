import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { REQUIRED_CI_JOB_WORKFLOW_PATH } from '../../release/ci-required-jobs.mjs';

const require = createRequire(import.meta.url);
const yaml = createRequire(require.resolve('eslint/package.json'))('js-yaml');
const owner = '.github/workflows/code-quality.yml';
const workflow = yaml.load(readFileSync(owner, 'utf8'));
const caller = workflow.jobs.duplication;
const job = yaml.load(readFileSync(caller.uses, 'utf8')).jobs.duplication;

test('the required duplication context belongs to Code Quality on every PR and main push', () => {
  assert.deepEqual(workflow.on.pull_request.types, ['opened', 'synchronize', 'reopened']);
  assert.deepEqual(workflow.on.push, { branches: ['main'] });
  assert.equal(workflow.on.pull_request.paths, undefined);
  assert.equal(workflow.on.pull_request['paths-ignore'], undefined);
  assert.ok(Object.hasOwn(workflow.on, 'workflow_dispatch'));
  assert.deepEqual(caller, { uses: './.github/workflows/duplication-report.yml' });
  // GitHub prefixes a reusable workflow job with the caller job ID.
  assert.equal(REQUIRED_CI_JOB_WORKFLOW_PATH[`duplication / ${job.name}`], owner);
  assert.equal(job['runs-on'], 'ubuntu-24.04');
  assert.equal(job.if, undefined);
  assert.equal(job['continue-on-error'], undefined);
  assert.ok(job.steps.every((step) => !step['continue-on-error']));
});

test('the detector gets the actual event base and failures still upload both report files', () => {
  const checkout = job.steps.find((step) => step.uses?.startsWith('actions/checkout@'));
  assert.equal(checkout.with['fetch-depth'], 0);
  assert.equal(checkout.with['persist-credentials'], false);
  const scan = job.steps.find((step) => step.run?.includes('check-duplication.mjs'));
  assert.equal(scan.if, undefined);
  assert.equal(
    scan.env.DUPLICATION_BASE,
    '${{ github.event.pull_request.base.sha || github.event.before }}',
  );
  assert.match(
    scan.run,
    /workflow_dispatch.*\^0\+\$.*then[\s\S]*--all[\s\S]*else[\s\S]*--base "\$DUPLICATION_BASE"/,
  );
  const upload = job.steps.find((step) => step.uses?.startsWith('actions/upload-artifact@'));
  assert.ok(job.steps.indexOf(upload) > job.steps.indexOf(scan));
  assert.equal(upload.if, '${{ always() }}');
  assert.equal(upload.with.path, 'artifacts/duplication/');
  assert.equal(upload.with['if-no-files-found'], 'error');
});
