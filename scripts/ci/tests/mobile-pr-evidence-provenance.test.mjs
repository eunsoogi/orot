import assert from 'node:assert/strict';
import { test } from 'node:test';
import { listPrEvidenceRuns } from '../mobile-pr-run-inventory.mjs';
import {
  ANCHOR,
  BASE,
  FORK_ID,
  HEAD,
  MOVED_HEAD,
  REPO,
  TESTS,
  baseJobs,
  completedArtifacts,
  createHarness,
  makePlan,
  makeRun,
  samePull,
} from './mobile-pr-evidence-fixture.mjs';

const forkPull = (number, headSha = MOVED_HEAD) => ({
  ...samePull(number, headSha),
  head: { sha: headSha, repo: { id: FORK_ID } },
});

test('closed pull fallback verifies repo identity while binding immutable merge parents', async () => {
  const run = makeRun();
  const artifacts = completedArtifacts(run.id, 71);
  const ok = createHarness({
    run,
    jobsByAttempt: { 1: baseJobs(1) },
    artifacts,
    pulls: { 71: samePull(71) },
  });
  const found = await ok.reader(run, run);
  assert.deepEqual(found.comparison.missedTests, [TESTS[4]]);
  assert.equal(found.misses[0].prNumber, 71);

  const fork = createHarness({
    run,
    jobsByAttempt: { 1: baseJobs(1) },
    artifacts,
    pulls: { 71: forkPull(71) },
  });
  await assert.rejects(() => fork.reader(run, run), /pull identity/);

  const badMerge = createHarness({
    run,
    jobsByAttempt: { 1: baseJobs(1) },
    artifacts,
    parents: [BASE, MOVED_HEAD],
    pulls: { 71: samePull(71, HEAD, BASE) },
  });
  await assert.rejects(() => badMerge.reader(run, run), /tested merge revision/);

  const badNum = createHarness({
    run,
    jobsByAttempt: { 1: baseJobs(1) },
    artifacts: completedArtifacts(run.id, '../99'),
  });
  await assert.rejects(() => badNum.reader(run, run), /pull identity/);
  assert.ok(!badNum.requests.some((p) => p.includes('/pulls/')));
});

test('populated inline pull_requests rejects mismatched or fork PR without fallback lookup', async () => {
  const runWithPull = makeRun({ pull_requests: [samePull(71)] });
  const mismatch = createHarness({
    run: runWithPull,
    jobsByAttempt: { 1: baseJobs(1) },
    artifacts: completedArtifacts(runWithPull.id, 72),
    pulls: { 72: samePull(72) },
  });
  await assert.rejects(() => mismatch.reader(runWithPull, runWithPull), /pull identity/);
  assert.ok(!mismatch.requests.some((p) => p.includes('/pulls/')));

  const runWithFork = makeRun({ pull_requests: [forkPull(71)] });
  const inlineFork = createHarness({
    run: runWithFork,
    jobsByAttempt: { 1: baseJobs(1) },
    artifacts: completedArtifacts(runWithFork.id, 71),
    pulls: { 71: samePull(71) },
  });
  await assert.rejects(() => inlineFork.reader(runWithFork, runWithFork), /pull identity/);
  assert.ok(!inlineFork.requests.some((p) => p.includes('/pulls/')));
});

test('selected-only pull identity uses commit pull lookup only when pull_requests is empty', async () => {
  const run = makeRun();
  const jobs = baseJobs(1, { shadow: { conclusion: 'skipped' } });
  const artifacts = { [`ci-mobile-plan-${run.id}-1`]: { 'plan.json': makePlan('selected') } };
  const ok = createHarness({
    run,
    jobsByAttempt: { 1: jobs },
    artifacts,
    commitPulls: [samePull(71)],
  });
  assert.deepEqual(await ok.reader(run, run), { misses: [], comparison: null });

  const fork = createHarness({
    run,
    jobsByAttempt: { 1: jobs },
    artifacts,
    commitPulls: [forkPull(71, HEAD)],
  });
  await assert.rejects(() => fork.reader(run, run), /selected-only pull identity/);

  const empty = createHarness({ run, jobsByAttempt: { 1: jobs }, artifacts, commitPulls: [] });
  await assert.rejects(() => empty.reader(run, run), /selected-only pull identity/);

  const runWithFork = makeRun({ pull_requests: [forkPull(71, HEAD)] });
  const inlineFork = createHarness({
    run: runWithFork,
    jobsByAttempt: { 1: jobs },
    artifacts,
    commitPulls: [samePull(71)],
  });
  await assert.rejects(
    () => inlineFork.reader(runWithFork, runWithFork),
    /selected-only pull identity/,
  );
  assert.ok(!inlineFork.requests.some((p) => p.includes('/commits/') && p.endsWith('/pulls')));
});

test('same-second inverted run IDs sort deterministically while ordering violations still fail', async () => {
  const [t0, tPrev, now] = [
    '2026-12-28T14:34:41Z',
    '2026-12-28T14:34:40Z',
    Date.parse('2026-12-28T14:35:00Z'),
  ];
  const read = (rows) => async () => ({ total_count: rows.length, workflow_runs: rows });
  const ok = await listPrEvidenceRuns(
    read([
      { id: 500, created_at: t0 },
      { id: 505, created_at: t0 },
      { id: 400, created_at: tPrev },
    ]),
    REPO,
    ANCHOR,
    now,
  );
  assert.deepEqual(
    ok.map((r) => r.id),
    [505, 500, 400],
  );
  await assert.rejects(
    () =>
      listPrEvidenceRuns(
        read([
          { id: 400, created_at: tPrev },
          { id: 500, created_at: t0 },
        ]),
        REPO,
        ANCHOR,
        now,
      ),
    /reordered or foreign/,
  );
  await assert.rejects(
    () =>
      listPrEvidenceRuns(
        read([{ id: 500, created_at: '2026-12-28T14:35:01Z' }]),
        REPO,
        ANCHOR,
        now,
      ),
    /reordered or foreign/,
  );
  await assert.rejects(
    () =>
      listPrEvidenceRuns(
        read([
          { id: 500, created_at: t0 },
          { id: 500, created_at: t0 },
        ]),
        REPO,
        ANCHOR,
        now,
      ),
    /ambiguous evidence identity/,
  );
});
