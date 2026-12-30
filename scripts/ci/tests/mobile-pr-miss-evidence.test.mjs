import assert from 'node:assert/strict';
import test from 'node:test';
import { mergePrMissCheckpoints } from '../mobile-pr-miss-evidence.mjs';
import { PR_ANCHOR, PR_MISSED, prEvidenceSetup as setup } from './mobile-pr-evidence-fixture.mjs';

test('a complete failed same-repository PR comparison becomes a positive missed-failure record', async () => {
  const { github, read } = setup();
  const { run } = github.add(5002, { failed: [PR_MISSED] });
  const result = await read();
  assert.equal(result.complete, true);
  assert.deepEqual(result.misses, [
    {
      sha: run.head_sha,
      test: PR_MISSED,
      kind: 'skip',
      runId: run.id,
      attempt: 1,
      prNumber: 5002,
      selectorVersion: PR_ANCHOR.selectorVersion,
    },
  ]);
  assert.deepEqual(result.checkpoint.observed, [
    {
      runId: run.id,
      headSha: run.head_sha,
      throughAttempt: 1,
    },
  ]);
  assert.equal(
    github.calls.filter(
      (call) => call.startsWith('download:') && call.endsWith('/jest-sanitized.json'),
    ).length,
    5,
  );
});

test('carry an earlier failed attempt through a later green attempt and advance only exact prefixes', async () => {
  const { github, read } = setup();
  const { run } = github.add(5002, { failed: [PR_MISSED] });
  const first = await read();
  github.addAttempt(run, 2);
  const second = await read();
  assert.equal(second.complete, true);
  assert.equal(second.misses[0].attempt, 1);
  assert.equal(second.checkpoint.observed[0].throughAttempt, 2);
  const next = await read({ checkpoint: second.checkpoint });
  assert.deepEqual(next.misses, []);
  assert.deepEqual(next.checkpoint, second.checkpoint);
  assert.deepEqual(
    mergePrMissCheckpoints([first.checkpoint, second.checkpoint]),
    second.checkpoint,
  );
});

test('the historical archived checkout remains valid after the PR live head and base move', async () => {
  const { github, read } = setup();
  const { run } = github.add(5002, { failed: [PR_MISSED] });
  run.pull_requests[0].head.sha = 'e'.repeat(40);
  run.pull_requests[0].base.sha = 'f'.repeat(40);
  const result = await read();
  assert.equal(result.complete, true);
  assert.equal(result.misses[0].sha, run.head_sha);
});

test('an unread earlier attempt keeps the result incomplete without losing a later observed miss', async () => {
  const { github, read } = setup();
  const { run } = github.add(5002);
  github.artifacts.delete(`${run.id}/ci-mobile-shadow-pilot-${run.id}-1`);
  github.addAttempt(run, 2, { failed: [PR_MISSED] });
  const result = await read();
  assert.equal(result.complete, false);
  assert.deepEqual(result.checkpoint.observed, []);
  assert.equal(result.misses[0].attempt, 2);
  assert.equal(result.misses[0].test, PR_MISSED);
});

test('selected, incomplete and foreign fork comparisons do not create qualifying misses', async () => {
  const { github, read } = setup();
  github.add(5001, { mode: 'selected', failed: [PR_MISSED] });
  const { run: partial } = github.add(5002, { incomplete: true, failed: [PR_MISSED] });
  github.artifacts.delete(`${partial.id}/ci-unit-component-mobile-5-${partial.id}-1`);
  github.jobs
    .get(`${partial.id}/1`)
    .find((job) => job.name.startsWith('mobile_shard_5 / ')).conclusion = 'cancelled';
  const { run } = github.add(5003, { failed: [PR_MISSED] });
  run.head_repository = { id: 2, full_name: 'another/orot', fork: true };
  const result = await read();
  assert.equal(result.complete, true);
  assert.deepEqual(result.misses, []);
  assert.deepEqual(
    result.checkpoint.observed.map((row) => row.runId),
    [5001, 5002],
  );
  assert.ok(!github.calls.some((call) => call.startsWith('download:5003/')));
});

test('a false incomplete marker cannot checkpoint an actually complete full failure', async () => {
  const { github, read } = setup();
  const { run } = github.add(5002, { incomplete: true, failed: [PR_MISSED] });
  const result = await read();
  assert.equal(result.complete, false);
  assert.deepEqual(result.checkpoint.observed, []);
  github.addAttempt(run, 2, { failed: [PR_MISSED] });
  const later = await read();
  assert.equal(later.complete, false);
  assert.deepEqual(later.checkpoint.observed, []);
  assert.equal(later.misses[0].test, PR_MISSED);
});

test('a still-running comparison cannot advance its checkpoint, but its completion is observed later', async () => {
  const { github, read } = setup();
  const { run } = github.add(5001, { status: 'in_progress', noReport: true });
  const first = await read();
  assert.equal(first.complete, true);
  assert.deepEqual(first.checkpoint.observed, []);
  github.addAttempt(run, 1, { failed: [PR_MISSED] });
  const later = await read({ checkpoint: first.checkpoint });
  assert.equal(later.complete, true);
  assert.equal(later.misses[0].test, PR_MISSED);
});

test('an earlier reviewed run rerun after the review boundary is never silently skipped', async () => {
  const { github, read } = setup();
  const { run } = github.add(5001, {
    createdAt: '2026-12-23T00:00:00Z',
    updatedAt: '2026-12-24T00:00:00Z',
  });
  const first = await read();
  assert.equal(first.complete, true);
  assert.deepEqual(first.misses, []);
  assert.ok(!github.calls.some((call) => call.startsWith('download:')));
  github.addAttempt(run, 2, { failed: [PR_MISSED] });
  const second = await read({ checkpoint: first.checkpoint });
  assert.equal(second.complete, true);
  assert.equal(second.misses[0].attempt, 2);
});

test('an unreviewed collection does not trust its draft cutoff and counts actual qualifying attempts', async () => {
  const { github, read } = setup();
  const { run } = github.add(5001, {
    failed: [PR_MISSED],
    createdAt: '2026-12-23T00:00:00Z',
    updatedAt: '2026-12-24T00:00:00Z',
  });
  github.addAttempt(run, 2, { updatedAt: '2026-12-25T00:00:00Z' });
  github.add(5002, { mode: 'selected' });
  const live = await read();
  assert.deepEqual(live.misses, []);
  const collected = await read({ includeReviewed: true });
  assert.equal(collected.complete, true);
  assert.deepEqual(collected.comparisons, [
    {
      runId: 5001,
      headSha: run.head_sha,
      selectorVersion: PR_ANCHOR.selectorVersion,
      missedTests: [PR_MISSED],
    },
  ]);
  assert.equal(collected.misses[0].attempt, 1);
  assert.equal(
    (await read({ includeReviewed: true, checkpoint: live.checkpoint })).complete,
    false,
  );
});

test('the reviewed interval cannot be replaced by a newer anchor that erases old observed runs', async () => {
  const { github, read } = setup();
  github.add(5001, { failed: [PR_MISSED] });
  const first = await read();
  const laterAnchor = {
    ...PR_ANCHOR,
    selectorVersion: 'b'.repeat(64),
    startedAt: '2026-12-30T00:00:00Z',
    reviewedThrough: '2026-12-30T08:00:00Z',
  };
  const next = await read({ anchor: laterAnchor, checkpoint: first.checkpoint });
  assert.equal(next.complete, true);
  assert.deepEqual(next.checkpoint.anchor, PR_ANCHOR);
  assert.deepEqual(next.checkpoint.observed, first.checkpoint.observed);
  assert.equal(
    mergePrMissCheckpoints([first.checkpoint, { ...first.checkpoint, anchor: laterAnchor }]),
    null,
  );
  assert.equal(
    mergePrMissCheckpoints([first.checkpoint, { ...first.checkpoint, observed: [null] }]),
    null,
  );
});

test('invalid/missing full provenance never counts as a clean complete comparison', async () => {
  const variants = [
    ({ plan }) => {
      plan.mode = 'selected';
    },
    ({ report }) => {
      report.headSha = 'f'.repeat(40);
    },
    ({ report }) => {
      report.selectionFalseNegatives = [];
      report.falseNegatives = [];
    },
    ({ shadow }) => {
      shadow.diffHeadSha = 'f'.repeat(40);
    },
    ({ github, run }) => {
      github.artifacts.get(`${run.id}/ci-mobile-shadow-pilot-${run.id}-1`).workflow_run.head_sha =
        'f'.repeat(40);
    },
    ({ github, run }) => {
      github.artifacts.get(`${run.id}/ci-mobile-plan-${run.id}-1`).expired = true;
    },
    ({ github, run }) => {
      github.artifacts.delete(`${run.id}/ci-unit-component-mobile-5-${run.id}-1`);
    },
    ({ github, run }) => {
      const shard = github.files.get(
        `${run.id}/ci-unit-component-mobile-5-${run.id}-1/jest-sanitized.json`,
      );
      shard.passedTests[0] = shard.passedTests[1];
    },
    ({ report }) => {
      report.baseSha = 'f'.repeat(40);
    },
    ({ run }) => {
      run.pull_requests[0].base.repo = { id: 2 };
    },
  ];
  for (const corrupt of variants) {
    const { github, read } = setup();
    const data = github.add(5002, { failed: [PR_MISSED] });
    corrupt({ github, ...data });
    const result = await read();
    assert.equal(result.complete, false, corrupt.toString());
    assert.deepEqual(result.checkpoint.observed, []);
    assert.deepEqual(result.misses, []);
  }
});

test('missing current PR comparison after a completed full attempt is unknown, not a pass', async () => {
  const { github, read } = setup();
  github.add(5001, { failed: [PR_MISSED], noReport: true });
  assert.equal((await read()).complete, false);
  const other = setup();
  other.github.add(5001, { mode: 'selected', noReport: true });
  assert.equal((await other.read()).complete, true);
});
