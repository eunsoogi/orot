import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { HEALTH_ARTIFACT } from '../mobile-selection-health.mjs';
import { currentVersions } from '../mobile-selection-qualification.mjs';
import { audit, observe } from '../run-mobile-selection.mjs';
import {
  change,
  HEAD,
  inputsFixture,
  pullRequest,
  sha,
  testPath,
  TESTS,
} from './mobile-selection-fixtures.mjs';
import { MOBILE_SHARD_COUNT } from '../mobile-selection-plan.mjs';
import { hosted, mainRun, prediction, qualify } from './mobile-selection-hosted-fixture.mjs';

const [ALPHA, BETA, GAMMA] = ['alpha', 'beta', 'gamma'].map(testPath);
const RUNTIME = { node: '22.23.2', arch: 'x64', image: 'ubuntu24-1', timezone: 'UTC' };

/** Write the shard results the way the lanes publish them, then run one command on them. */
async function withLanes({ failed = [], shards = MOBILE_SHARD_COUNT, runtimes = [RUNTIME] }, run) {
  const directory = mkdtempSync(join(tmpdir(), 'mobile-selection-commands-'));
  const write = (name, value) => {
    const path = join(directory, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify(value));
    return path;
  };
  try {
    for (let shard = 0; shard < shards; shard += 1) {
      const own = TESTS.filter((_, index) => index % MOBILE_SHARD_COUNT === shard);
      write(`lanes/${shard}/jest-sanitized.json`, {
        complete: true,
        totalSuites: own.length,
        passedTests: own.filter((name) => !failed.includes(name)),
        failedTests: own.filter((name) => failed.includes(name)),
      });
      write(`lanes/${shard}/runtime.json`, runtimes[shard % runtimes.length]);
    }
    const read = (name) => JSON.parse(readFileSync(join(directory, name), 'utf8'));
    return await run({ path: (name) => join(directory, name), write, read });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

const auditMain = (github, number, { qualification = qualify(), runId = 900, ...lanes }) =>
  withLanes(lanes, async ({ path, read }) => {
    const env = { GITHUB_SHA: sha(number), GITHUB_RUN_ID: `${runId}` };
    await audit(env, [path('lanes'), path('health.json')], {
      evidence: github.evidence,
      readInputs: () => inputsFixture(),
      predictTests: () => prediction([ALPHA]),
      qualification,
    });
    return read('health.json');
  });

test('the main audit records only failures that the prediction left out', async () => {
  const github = hosted();
  await mainRun(github, 1);
  const state = await auditMain(github, 2, { failed: [ALPHA, BETA] });
  assert.equal(state.complete, true);
  assert.deepEqual(state.failed, [ALPHA, BETA]);
  assert.deepEqual(state.misses, [{ sha: sha(2), test: BETA, kind: 'skip', runId: 900 }]);
  // A lost shard leaves the comparison incomplete instead of clean.
  for (let shards = 1; shards < MOBILE_SHARD_COUNT; shards += 1)
    assert.equal((await auditMain(github, 2, { shards })).complete, false, `${shards} shards`);
});

test('the main audit reads what the merged pull request really ran', async () => {
  const github = hosted();
  await mainRun(github, 1);
  github.pulls.push({ number: 7, merge_commit_sha: sha(2), head: { sha: HEAD } });
  const run = { event: 'pull_request', head_branch: 'work/topic', head_sha: HEAD };
  const failed = { failed: [ALPHA] };
  // Without that record nobody can tell whether the failure was skipped, so the audit fails.
  await assert.rejects(auditMain(github, 2, failed), /plan of pull request 7 is unavailable/);
  const plan = { mode: 'selected', tests: { [ALPHA]: { action: 'reuse' } } };
  github.add(run, { 'ci-mobile-plan-$RUN-1': plan });
  assert.deepEqual(
    (await auditMain(github, 2, failed)).misses.map(({ test: name, kind }) => [name, kind]),
    [[ALPHA, 'reuse']],
  );
});

test('rerunning a main audit keeps the miss that its first attempt recorded', async () => {
  const github = hosted();
  await mainRun(github, 1);
  const runId = github.add({ event: 'push', head_branch: 'main', head_sha: sha(2) });
  github.files.set(
    `${runId}/${HEALTH_ARTIFACT}`,
    await auditMain(github, 2, { runId, failed: [BETA] }),
  );
  const rerun = await auditMain(github, 2, { runId });
  assert.deepEqual(
    rerun.misses.map((miss) => miss.test),
    [BETA],
  );
});

test('a pull request records comparable passes and reports what reuse would have missed', async () => {
  const github = hosted();
  const inputs = inputsFixture();
  const run = { event: 'pull_request', head_branch: 'work/topic', head_sha: HEAD };
  const earlier = {
    schemaVersion: 1,
    runId: 1,
    headSha: HEAD,
    prNumber: 7,
    passed: inputs.digests,
  };
  github.add(
    { ...run, pull_requests: [{ number: 7 }] },
    { 'ci-mobile-pass-evidence-$RUN-1': earlier },
  );
  const observed = (lanes, mode = 'full') =>
    withLanes(lanes, async ({ path, write, read }) => {
      const env = {
        GITHUB_EVENT_PATH: write('event.json', pullRequest()),
        GITHUB_RUN_ID: '900',
        MOBILE_MODE: mode,
      };
      await observe(env, [path('lanes'), path('passes'), path('reuse.json')], {
        evidence: github.evidence,
        readInputs: ({ runtime }) => (runtime ? inputs : inputsFixture({ digests: {} })),
        diff: () => [change(GAMMA)],
      });
      return { passes: read('passes/evidence.json'), reuse: read('reuse.json') };
    });
  const { passes, reuse } = await observed({ failed: [BETA] });
  assert.deepEqual([passes.runId, passes.headSha, passes.prNumber], [900, HEAD, 7]);
  assert.equal(passes.passed[ALPHA], inputs.digests[ALPHA]);
  assert.equal(passes.passed[BETA], undefined);
  // The changed test is never proposed; the seeded failure of an unchanged test is reported.
  assert.equal(reuse.proposedCount, TESTS.length - 1);
  assert.deepEqual([reuse.complete, reuse.missed], [true, [BETA]]);
  assert.equal(reuse.reuseVersion, currentVersions().reuse);

  const mixed = await observed({ runtimes: [RUNTIME, { ...RUNTIME, image: 'ubuntu24-2' }] });
  assert.deepEqual([mixed.passes.passed, mixed.reuse.proposedCount], [{}, 0]);
  assert.equal((await observed({ shards: 2 })).reuse.complete, false);
  assert.equal((await observed({}, 'selected')).reuse.complete, false);
});
