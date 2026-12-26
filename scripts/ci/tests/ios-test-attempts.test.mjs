import assert from 'node:assert/strict';
import test from 'node:test';
import { describeTestAttempts, JOB_PREFIXES } from '../ios-test-attempts.mjs';
import { NOT_ACQUIRED } from '../rerun-unassigned-mac-jobs.mjs';
import { workflow } from './fixtures/ios-workflow.mjs';

const sha = 'a'.repeat(40);
const FOCUSED = JOB_PREFIXES.candidate;
const TIME_LIMIT = 'The job has exceeded the maximum execution time of 20m0s';
let clock = 0;
const job = (name, conclusion, change = {}) => ({
  id: ++clock,
  run_id: 500,
  name,
  conclusion,
  runner_id: 12,
  steps: [{ name: 'Set up job' }],
  started_at: new Date(clock * 1000).toISOString(),
  ...change,
});
const noMac = (name, message = NOT_ACQUIRED) =>
  job(name, 'cancelled', { runner_id: 0, steps: [], message });
/** GitHub lists a job that was not repeated under a new id with its old start. */
const carried = (entry) => ({ ...entry, id: ++clock });

/** Answer the attempts of run 500 from `history`, whose first entry is attempt 1. */
async function describe(history, { scope = 'candidate', needs, cohorts = [], broken } = {}) {
  const reads = [];
  const text = await describeTestAttempts({
    scope,
    needs: needs ?? { products: { outputs: { artifact_name: 'ios-focused-products-500-1' } } },
    cohorts,
    env: {
      GITHUB_REPOSITORY: 'eunsoogi/orot',
      GITHUB_RUN_ID: '500',
      GITHUB_RUN_ATTEMPT: String(history.length),
      GITHUB_SHA: sha,
      GITHUB_TOKEN: 'read-only-test-token',
    },
    fetchImpl: async (url) => {
      reads.push(url);
      if (broken?.test(url)) return { ok: false, status: 403 };
      const attempt = Number(/attempts\/(\d+)/.exec(url)?.[1]);
      const check = Number(/check-runs\/(\d+)/.exec(url)?.[1]);
      const body = check
        ? [{ message: history.flat().find(({ id }) => id === check).message }]
        : url.includes('/jobs?')
          ? { jobs: history[attempt - 1] }
          : { id: 500, run_attempt: attempt, head_sha: sha };
      return { ok: true, json: async () => body };
    },
  });
  return { text, reads };
}
const rows = ({ text }) => text.split('\n').filter((line) => /^\| .*attempt/.test(line));
const name = FOCUSED + 'Test / Selection';

test('the summary names both attempts and whether the test job failed or had no Mac', async () => {
  for (const [first, before] of [
    [job(name, 'failure'), 'real failure'],
    [noMac(name), 'no Mac'],
    [job(name, 'cancelled', { message: TIME_LIMIT }), 'time limit'],
    [noMac(name, 'The run was canceled by @someone.'), 'cancelled'],
  ])
    for (const conclusion of ['success', 'failure']) {
      const result = await describe([[first], [job(name, conclusion)]]);
      assert.deepEqual(rows(result), [
        `| ${name} | attempt 2 | attempt 1 | attempt 1: ${before} |`,
      ]);
      assert.match(result.text, /It changes no result/);
    }
});

test('a run without a rerun has no such line and asks GitHub nothing', async () => {
  const { text, reads } = await describe([[job(name, 'success')]]);
  assert.deepEqual([text, reads], ['', []]);
});

test('a build of the same attempt and a test that was not repeated have no such line', async () => {
  const passed = job(name, 'success');
  assert.equal((await describe([[passed], [carried(passed)]])).text, '');
  const needs = { products: { outputs: { artifact_name: 'ios-focused-products-500-2' } } };
  assert.equal((await describe([[passed], [job(name, 'success')]], { needs })).text, '');
  // The repeated job got no Mac again, so there is no result from a later attempt.
  assert.equal((await describe([[noMac(name)], [noMac(name)]])).text, '');
});

test('a real failure stays visible when a later attempt then got no Mac', async () => {
  const last = job(name, 'success');
  const history = [[job(name, 'failure')], [noMac(name)], [last], [carried(last)]];
  assert.deepEqual(rows(await describe(history)), [
    `| ${name} | attempt 3 | attempt 1 | attempt 1: real failure, attempt 2: no Mac |`,
  ]);
});

test('a complete run compares each test job with the build of its own configuration', async () => {
  const made = (label, attempt) => ({ outputs: { artifact_name: `ios-${label}-500-${attempt}` } });
  const needs = {
    debug_products: made('test-debug-products', 2),
    release_products: made('test-release-products', 1),
    oauth_products: made('oauth-products', 1),
  };
  const names = ['Test / Provider', 'Test / UI', 'Test / OAuth'];
  const history = [names.map(noMac).map((entry) => ({ ...entry, message: NOT_ACQUIRED }))];
  history.push(names.map((entry) => job(entry, 'success')));
  const cohorts = ['provider', 'core-ui'];
  assert.deepEqual(rows(await describe(history, { scope: 'full', needs, cohorts })), [
    '| Test / UI | attempt 2 | attempt 1 | attempt 1: no Mac |',
    '| Test / OAuth | attempt 2 | attempt 1 | attempt 1: no Mac |',
  ]);
  // Before a build exists there is nothing to compare.
  assert.equal((await describe([[], []], { scope: 'full', needs: {} })).text, '');
});

test('unreadable records are reported instead of guessed', async () => {
  const history = [[noMac(name)], [job(name, 'success')]];
  const jobs = await describe(history, { broken: /attempts\/1/ });
  assert.match(jobs.text, /could not be read: GitHub Actions API returned 403.*changes no result/);
  const annotations = await describe(history, { broken: /annotations/ });
  assert.match(annotations.text, /attempt 1: did not finish, and its reason could not be read/);
});

test('the line is written beside the result and cannot change it', () => {
  const action = './.github/actions/ios-test-attempts';
  for (const file of ['ios-focused.yml', 'ios-test-completeness.yml']) {
    const { steps } = workflow('.github/workflows/' + file).jobs.completeness;
    const [step, ...others] = steps.filter((entry) => entry.uses === action);
    assert.deepEqual([others.length, step.if, step['continue-on-error']], [0, 'always()', true]);
    assert.equal(step.id, undefined);
  }
  const { outputs, runs } = workflow(action + '/action.yml');
  assert.deepEqual([outputs, runs.steps.length], [undefined, 1]);
});

test('the job name prefixes follow the workflows that call the focused run', () => {
  const e2e = workflow('.github/workflows/e2e-test.yml').jobs;
  const nested = workflow('.github/workflows/ios-candidate.yml').jobs.execution.name;
  // The caller has no name, so GitHub shows its id.
  assert.equal(e2e.candidate.name, undefined);
  assert.equal(JOB_PREFIXES.candidate, `candidate / ${nested} / `);
  assert.equal(JOB_PREFIXES.authentication, `${e2e.authentication.name} / `);
  assert.equal(
    workflow('.github/workflows/ios-focused.yml').jobs.execution.name,
    'Test / Selection',
  );
});
