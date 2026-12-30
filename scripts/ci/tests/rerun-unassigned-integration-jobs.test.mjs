import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import test from 'node:test';
import {
  NOT_ACQUIRED,
  requestRerun,
  selectUnassignedMacJob,
} from '../rerun-unassigned-mac-jobs.mjs';
import { workflow } from './fixtures/ios-workflow.mjs';

const REPO = { id: 1400991370 };
const HEAD = 'a'.repeat(40);
const FOCUSED = 'Test / Keychain authentication / ';
const TIME_LIMIT = 'The job has exceeded the maximum execution time of 20m0s';
const PERSON = 'The run was canceled by @someone.';

// Shapes follow run 51723382764, attempt 5: a focused test job that got no Mac.
const run = {
  id: 500,
  path: '.github/workflows/integration-test.yml',
  event: 'workflow_dispatch',
  head_branch: 'work/example',
  head_sha: HEAD,
  run_attempt: 1,
  status: 'completed',
  conclusion: 'failure',
  repository: REPO,
  head_repository: REPO,
};
const pull = { number: 20, head: { sha: HEAD, repo: REPO } };
let nextId = 900;
const job = (name, conclusion, change = {}) => ({
  id: nextId++,
  run_id: 500,
  run_attempt: 1,
  head_sha: HEAD,
  name,
  status: 'completed',
  conclusion,
  labels: [name.includes('Validate / ') ? 'ubuntu-24.04' : 'xcode-27'],
  runner_id: conclusion === 'skipped' ? 0 : 12,
  steps: conclusion === 'skipped' ? [] : [{ name: 'Set up job' }],
  ...change,
});
const missed = (name, message = NOT_ACQUIRED, conclusion = 'cancelled') =>
  job(name, conclusion, { runner_id: 0, steps: [], message });
const focused = () => [
  job(FOCUSED + 'Build / Release', 'success'),
  missed(FOCUSED + 'Test / Selection'),
  job(FOCUSED + 'Test', 'skipped'),
  job(FOCUSED + 'Validate / Complete', 'failure'),
];

async function decide(jobs = focused(), { change = {}, pulls = [pull], reads = [] } = {}) {
  const current = { ...run, ...change };
  const attempt = current.run_attempt;
  return selectUnassignedMacJob({ runId: 500, attempt }, async (path) => {
    reads.push(path);
    if (path === 'actions/runs/500') return current;
    if (path.startsWith(`actions/runs/500/attempts/${attempt}/jobs?`))
      return {
        total_count: jobs.length,
        jobs: jobs.map((entry) => ({ ...entry, run_attempt: attempt })),
      };
    const checked = jobs.find(({ id }) => path.startsWith(`check-runs/${id}/annotations?`));
    if (checked) return checked.message ? [{ message: checked.message }] : [];
    if (path.startsWith('pulls?')) return pulls;
    if (path.startsWith('actions/workflows/integration-test.yml/runs?event=schedule&'))
      return { total_count: 1, workflow_runs: [current] };
    throw new Error('Unexpected request ' + path);
  });
}
const reason = async (...input) => {
  const decision = await decide(...input);
  assert.equal(decision.rerun, false);
  return decision.reason;
};
const main = { change: { head_branch: 'main' }, pulls: [] };

test('a branch run that a person started gets its missed test or build job again', async () => {
  const jobs = focused();
  const { rerun, jobId, alsoMissed } = await decide(jobs);
  assert.deepEqual([rerun, jobId, alsoMissed], [true, jobs[1].id, []]);
  // Run 51755178167: the build got no Mac, so its test never started.
  const build = missed(FOCUSED + 'Build / Release');
  const others = [job(FOCUSED + 'Test / Selection', 'skipped'), focused().at(-1)];
  assert.equal((await decide([build, ...others])).jobId, build.id);
  assert.equal((await decide(focused(), { change: { run_attempt: 3 } })).rerun, true);
  assert.equal(await reason(focused(), { change: { run_attempt: 4 } }), 'attempt-limit');
});

test('a run started by hand keeps the protections for the newest commit and for forks', async () => {
  const at = (head) => ({ pulls: [{ ...pull, head: { ...pull.head, ...head } }] });
  assert.equal(await reason(focused(), at({ sha: 'b'.repeat(40) })), 'newer-commit');
  assert.equal(await reason(focused(), at({ repo: { id: 7 } })), 'newer-commit');
  assert.equal(await reason(focused(), { pulls: [] }), 'no-single-open-pull-request');
  assert.equal(await reason(focused(), { pulls: [pull, pull] }), 'no-single-open-pull-request');
  const fork = { change: { head_repository: { id: 7 } } };
  assert.equal(await reason(focused(), fork), 'other-repository');
  // A run started by hand cancels no other run, so the run list is not read.
  const reads = [];
  await decide(focused(), { reads });
  assert.ok(reads.every((path) => !path.startsWith('actions/workflows/')));
  assert.equal(workflow(run.path).concurrency['cancel-in-progress'], false);
});

test('complete runs on main are repeated without a pull request, daily or by hand', async () => {
  for (const event of ['schedule', 'workflow_dispatch']) {
    const jobs = [missed('Test / Core'), job('Validate / Complete', 'failure')];
    const change = { ...main.change, event };
    assert.equal((await decide(jobs, { ...main, change })).jobId, jobs[0].id);
  }
});

test('a run of E2E Test is never repeated, whoever started it', async () => {
  for (const event of ['schedule', 'workflow_dispatch']) {
    const change = { ...main.change, event, path: '.github/workflows/e2e-test.yml' };
    const reads = [];
    assert.equal(
      await reason([missed('Test / Core')], { ...main, change, reads }),
      'other-workflow',
    );
    assert.deepEqual(reads, ['actions/runs/500']);
  }
});

test('several missed jobs are repeated together only when nothing else failed', async () => {
  const both = [missed('Build / Release'), missed('Test / OAuth', NOT_ACQUIRED, 'failure')];
  const verdicts = ['Complete', 'Build', 'UI'].map((name) => job('Validate / ' + name, 'failure'));
  const rest = [job('Test / UI', 'success'), job('Test / Speech', 'skipped'), ...verdicts];
  const decision = await decide([...both, ...rest], main);
  assert.deepEqual([decision.rerun, decision.alsoMissed], [true, ['Test / OAuth']]);

  // Repeating all failures would also repeat this one. A single missed job is repeated by its own id.
  const failure = job('Test / Provider', 'failure');
  const reasons = 'several-missed-beside-a-failure';
  assert.equal(await reason([...both, failure, ...rest], main), reasons);
  assert.equal((await decide([both[0], failure, ...rest], main)).jobId, both[0].id);
  // Run 51716527607 also held jobs that ran into the time limit.
  const late = job('Test / Provider', 'cancelled', { message: TIME_LIMIT });
  assert.equal(await reason([...both, late, ...rest], main), 'cancelled-for-another-reason');
});

test('real failures, time limits and cancellations by people are never repeated', async () => {
  const name = FOCUSED + 'Test / Selection';
  const only = (entry) => reason([entry, focused().at(-1)]);
  assert.equal(await only(job(name, 'failure')), 'no-unassigned-mac-job');
  assert.equal(
    await only(job(name, 'cancelled', { message: TIME_LIMIT })),
    'cancelled-for-another-reason',
  );
  for (const conclusion of ['cancelled', 'failure'])
    for (const message of [PERSON, undefined])
      assert.equal(
        await only(missed(name, message ?? '', conclusion)),
        'cancelled-for-another-reason',
      );
  // One of two jobs got no Mac, and then a person stopped the run.
  const jobs = [missed('Test / Core'), missed('Test / UI', PERSON)];
  assert.equal(await reason(jobs, main), 'cancelled-for-another-reason');
  const linux = missed('Plan / Coverage');
  assert.equal(
    await reason([{ ...linux, labels: ['ubuntu-24.04'] }], main),
    'cancelled-for-another-reason',
  );
});

test('the rerun request names only missed jobs and is sent once', async () => {
  const requests = [];
  const answer =
    (ok, status) =>
    async (url, { method, body }) =>
      requests.push([method, url, body]) && { ok, status };
  const one = { runId: 500, jobId: 900, alsoMissed: [] };
  await requestRerun(one, 'token', answer(true, 201));
  await assert.rejects(requestRerun(one, 'token', answer(false, 403)), /API 403/);
  await requestRerun({ ...one, alsoMissed: ['Test / OAuth'] }, 'token', answer(true, 201));
  const api = 'https://api.github.com/repos/eunsoogi/orot/actions';
  // No request carries inputs or a revision, so GitHub repeats the run that was started.
  const request = ['POST', `${api}/jobs/900/rerun`, undefined];
  assert.deepEqual(requests, [
    request,
    request,
    ['POST', `${api}/runs/500/rerun-failed-jobs`, undefined],
  ]);
});

test('every Mac job that Integration Test can start carries the label that the rule looks for', () => {
  const files = readdirSync('.github/workflows').filter((file) =>
    /^(ios-|e2e-|integration-)/.test(file),
  );
  const labels = files.flatMap((file) =>
    Object.values(workflow('.github/workflows/' + file).jobs).map((entry) => entry['runs-on']),
  );
  assert.deepEqual([...new Set(labels.filter(Boolean))].sort(), ['ubuntu-24.04', 'xcode-27']);
});
