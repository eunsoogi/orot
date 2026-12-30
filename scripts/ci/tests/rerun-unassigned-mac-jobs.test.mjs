import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import {
  MAC_JOBS,
  MAX_ATTEMPTS,
  NOT_ACQUIRED,
  selectUnassignedMacJob,
} from '../rerun-unassigned-mac-jobs.mjs';
import { workflow } from './fixtures/ios-workflow.mjs';

const manager = workflow('.github/workflows/rerun-unassigned-mac-jobs.yml');
const [COMPILE, UNIT, INTEGRATION] = Object.keys(MAC_JOBS);
const REPO = { id: 1400991370, full_name: 'eunsoogi/orot' };
const FORK = { id: 7, full_name: 'someone/orot' };
const HEAD = 'a'.repeat(40);

// The shapes and values follow recorded answers for a Swift host job that got no Mac.
const baseRun = {
  id: 500,
  path: UNIT,
  event: 'pull_request',
  head_branch: 'work/example',
  head_sha: HEAD,
  run_attempt: 1,
  status: 'completed',
  conclusion: 'cancelled',
  repository: REPO,
  head_repository: REPO,
};
const missed = {
  id: 900,
  run_id: 500,
  run_attempt: 1,
  head_sha: HEAD,
  name: 'Swift host regressions',
  status: 'completed',
  conclusion: 'cancelled',
  labels: ['xcode-27'],
  runner_id: 0,
  steps: [],
};
const passed = {
  ...missed,
  id: 901,
  name: 'TypeScript typecheck',
  conclusion: 'success',
  labels: ['ubuntu-24.04'],
  runner_id: 12,
  steps: [{ name: 'Set up job' }],
};
const pull = { number: 20, head: { sha: HEAD, repo: REPO } };

/** Answer each API path from records and remember which paths were read. */
async function decide({
  run = {},
  job = {},
  others = [passed],
  annotations = [{ message: NOT_ACQUIRED }],
  pulls = [pull],
  newer = [],
  event = {},
  jobTotal,
  runTotal,
} = {}) {
  const current = { ...baseRun, ...run };
  const attempt = current.run_attempt;
  const jobs = [{ ...missed, run_attempt: attempt, ...job }, ...others];
  const runs = [...newer, current];
  const reads = [];
  const read = async (path) => {
    reads.push(path);
    if (path === 'actions/runs/500') return current;
    if (path.startsWith(`actions/runs/500/attempts/${attempt}/jobs?`))
      return { total_count: jobTotal ?? jobs.length, jobs };
    const checked = jobs.find(({ id }) => path.startsWith(`check-runs/${id}/annotations?`));
    if (checked) return checked.annotations ?? annotations;
    if (path.startsWith('actions/workflows/')) {
      assert.match(path, new RegExp(`event=${current.event}&head_sha=${current.head_sha}&`));
      return { total_count: runTotal ?? runs.length, workflow_runs: runs };
    }
    if (path.startsWith('pulls?')) {
      assert.match(path, /state=open&head=eunsoogi%3Awork%2Fexample&/);
      return pulls;
    }
    throw new Error('Unexpected request ' + path);
  };
  return { ...(await selectUnassignedMacJob({ runId: 500, attempt, ...event }, read)), reads };
}

const refuse = async (change, reason) => {
  const decision = await decide(change);
  assert.deepEqual([decision.rerun, decision.reason], [false, reason], JSON.stringify(change));
  return decision;
};

test('a job that got no Mac is selected alone, for a pull request and for main', async () => {
  const selected = await decide();
  assert.deepEqual([selected.rerun, selected.jobId], [true, 900]);
  // A real failure elsewhere in the run keeps its result.
  const failed = { ...passed, id: 902, conclusion: 'failure' };
  assert.equal((await decide({ run: { conclusion: 'failure' }, others: [failed] })).jobId, 900);
  const compile = { name: 'Compile OrotMobile for iOS' };
  // The required Linux check fails because of the missing compile and is repeated as its dependent.
  const required = { ...passed, name: 'iOS app compile', conclusion: 'failure' };
  for (const event of ['push', 'schedule']) {
    const run = { path: COMPILE, event, head_branch: 'main', conclusion: 'failure' };
    const decision = await decide({ run, job: compile, others: [required], pulls: [] });
    assert.equal(decision.jobId, 900);
  }
});

test('failures, timeouts, started jobs and deliberate cancellations are never repeated', async () => {
  for (const conclusion of ['timed_out', 'success', 'skipped'])
    await refuse({ run: { conclusion: 'failure' }, job: { conclusion } }, 'no-unassigned-mac-job');
  const failed = { conclusion: 'failure', runner_id: 5, steps: [{ name: 'Set up job' }] };
  await refuse({ run: { conclusion: 'failure' }, job: failed }, 'no-unassigned-mac-job');
  for (const job of [
    { runner_id: 5 },
    { steps: [{ name: 'Set up job' }] },
    { steps: undefined },
    { labels: ['ubuntu-24.04'] },
    { labels: ['xcode-27', 'extra'] },
    { name: 'Another job' },
    { status: 'in_progress' },
    { run_id: 501 },
    { head_sha: 'b'.repeat(40) },
  ])
    await refuse({ job }, 'cancelled-for-another-reason');
  // Both conclusions of a job without steps are told apart by the annotation alone.
  assert.equal((await decide({ job: { conclusion: 'failure' } })).jobId, 900);
  for (const messages of [
    [],
    ['Canceling since a higher priority waiting request for Unit Test-20 exists'],
    ['The run was canceled by @someone.'],
    [NOT_ACQUIRED, 'The run was canceled by @someone.'],
    [`${NOT_ACQUIRED}!`],
  ]) {
    const annotations = messages.map((message) => ({ message }));
    for (const conclusion of ['cancelled', 'failure'])
      await refuse({ annotations, job: { conclusion } }, 'cancelled-for-another-reason');
  }
  // Someone stopped the whole run while the Mac job was still missing.
  await refuse(
    { others: [{ ...passed, conclusion: 'cancelled' }] },
    'cancelled-for-another-reason',
  );
});

test('the attempt limit ends every sequence of misses', async () => {
  const reruns = [];
  for (let attempt = 1; attempt <= MAX_ATTEMPTS + 3; attempt++) {
    const decision = await decide({ run: { run_attempt: attempt } });
    if (decision.rerun) reruns.push(attempt);
    else assert.equal(decision.reason, 'attempt-limit');
  }
  assert.deepEqual(reruns, [1, 2, 3]);
  // The workflow repeats the number only to save a runner, so both must agree.
  assert.match(manager.jobs.rerun.if, new RegExp(`run_attempt < ${MAX_ATTEMPTS} `));
});

test('an attempt that was already replaced gets no second rerun', async () => {
  await refuse({ run: { run_attempt: 2 }, event: { attempt: 1 } }, 'attempt-already-replaced');
  await refuse({ run: { status: 'in_progress', conclusion: null } }, 'nothing-missing');
  await refuse({ run: { conclusion: 'success' } }, 'nothing-missing');
});

test('forks, other workflows, other branches and malformed events stop before any job is read', async () => {
  for (const [run, reason] of [
    [{ head_repository: FORK }, 'other-repository'],
    [{ head_repository: null }, 'other-repository'],
    [{ repository: FORK }, 'other-repository'],
    [{ path: INTEGRATION }, 'other-event'],
    [{ path: INTEGRATION, event: 'schedule' }, 'other-branch'],
    [{ path: COMPILE, event: 'workflow_dispatch', head_branch: 'main' }, 'other-event'],
    [{ path: '.github/workflows/rerun-unassigned-mac-jobs.yml' }, 'other-workflow'],
    [{ path: 'constructor' }, 'other-workflow'],
    [{ path: '.github/workflows/e2e-test.yml', head_branch: 'main' }, 'other-workflow'],
    [{ event: 'workflow_dispatch' }, 'other-event'],
    [{ event: 'push' }, 'other-branch'],
    [{ head_sha: '../../user' }, 'invalid-run'],
  ])
    assert.deepEqual((await refuse({ run }, reason)).reads, ['actions/runs/500']);
  for (const event of [{ runId: '500' }, { runId: undefined }, { attempt: 0 }, { attempt: '1' }])
    assert.deepEqual((await refuse({ event }, 'invalid-event')).reads, []);
});

test('an outdated run stays finished, so it cannot cancel the checks of a newer commit', async () => {
  const other = { ...pull, head: { ...pull.head, sha: 'b'.repeat(40) } };
  await refuse({ pulls: [other] }, 'newer-commit');
  await refuse({ pulls: [{ ...pull, head: { sha: HEAD, repo: FORK } }] }, 'newer-commit');
  await refuse({ pulls: [] }, 'no-single-open-pull-request');
  await refuse({ pulls: [pull, { ...pull, number: 21 }] }, 'no-single-open-pull-request');
  await refuse({ newer: [{ ...baseRun, id: 501 }] }, 'newer-run');
});

test('an incomplete or missing answer never leads to a rerun', async () => {
  await refuse({ jobTotal: 101 }, 'job-list-incomplete');
  await refuse({ runTotal: 101 }, 'run-list-incomplete');
  // GitHub returns at most 50 annotations and no total: a different one may be on the next page.
  const annotations = Array(50).fill({ message: NOT_ACQUIRED });
  await refuse({ annotations }, 'annotation-list-incomplete');
  await assert.rejects(decide({ annotations: Promise.reject(new Error('API 502')) }), /API 502/);
});

test('only this job may write, and it runs no code or text of the finished run', () => {
  assert.deepEqual(manager.permissions, {});
  assert.deepEqual(Object.keys(manager.jobs), ['rerun']);
  const { rerun } = manager.jobs;
  assert.deepEqual(rerun.permissions, {
    actions: 'write',
    checks: 'read',
    contents: 'read',
    'pull-requests': 'read',
  });
  assert.equal(rerun['runs-on'], 'ubuntu-24.04');
  assert.match(rerun.if, /head_repository\.id == github\.repository_id/);
  assert.deepEqual(rerun.steps[0].with, { 'persist-credentials': false });
  assert.equal(rerun.steps.at(-1).run, 'node scripts/ci/rerun-unassigned-mac-jobs.mjs');
  assert.doesNotMatch(JSON.stringify(rerun.steps), /github\.event|head_sha|head_branch|download/);
});

test('the workflow listens to the known workflows and not to itself', () => {
  assert.deepEqual(Object.keys(manager.on), ['workflow_run']);
  assert.deepEqual(manager.on.workflow_run.types, ['completed']);
  const names = Object.keys(MAC_JOBS).map((path) => workflow(path).name);
  assert.deepEqual([...manager.on.workflow_run.workflows].sort(), names.sort());
  assert.ok(!manager.on.workflow_run.workflows.includes(manager.name));
  for (const file of readdirSync('.github/workflows')) {
    const path = `.github/workflows/${file}`;
    // A duplicate display name would also start this workflow.
    if (!Object.hasOwn(MAC_JOBS, path)) assert.ok(!names.includes(workflow(path).name), path);
  }
});

test('each workflow that starts for a pull request still has exactly one Mac job, under the expected name', () => {
  for (const [path, name] of Object.entries(MAC_JOBS).filter(([path]) => path !== INTEGRATION)) {
    const jobs = Object.values(workflow(path).jobs).filter((job) => job['runs-on'] === 'xcode-27');
    assert.deepEqual([path, jobs.map((job) => job.name)], [path, [name]]);
  }
  assert.doesNotMatch(readFileSync(COMPILE, 'utf8') + readFileSync(UNIT, 'utf8'), /actions: write/);
});
