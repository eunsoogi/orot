import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { HEALTH_ARTIFACT } from '../mobile-selection-health.mjs';
import { audit } from '../run-mobile-selection.mjs';
import { HEAD, inputsFixture, sha, testPath, TESTS } from './mobile-selection-fixtures.mjs';
import { PR_ANCHOR, PR_MISSED, prEvidenceFixture } from './mobile-pr-evidence-fixture.mjs';
import { MOBILE_SHARD_COUNT } from '../mobile-selection-plan.mjs';
import { hosted, mainRun, prediction, qualify } from './mobile-selection-hosted-fixture.mjs';

const [ALPHA, BETA] = ['alpha', 'beta'].map(testPath);

/** Write the shard results the way the lanes publish them, then run one command on them. */
async function withLanes({ failed = [], shards = MOBILE_SHARD_COUNT }, run) {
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

test('the actual main audit records PR misses even while the current selector is unqualified', async () => {
  const prEvidence = prEvidenceFixture();
  const github = hosted({ prEvidence });
  const qualification = qualify({ prEvidenceAnchor: PR_ANCHOR });
  await mainRun(github, 1, { qualification: { ...qualification, selection: false } });
  const { run } = prEvidence.add(401, { failed: [PR_MISSED] });
  const unqualified = { selection: false, reason: 'selector-changed-since-report' };
  const state = await auditMain(github, 2, { qualification: unqualified });
  assert.equal(state.qualification, null);
  assert.equal(state.misses[0].sha, run.head_sha);
  assert.equal(state.misses[0].test, PR_MISSED);
  assert.equal(state.prEvidenceCheckpoint.observed[0].throughAttempt, 1);
  github.files.set('900/' + HEALTH_ARTIFACT, state);
  prEvidence.addAttempt(run, 2, { failed: [] });
  const later = await auditMain(github, 2, { qualification: unqualified });
  assert.deepEqual(later.misses, state.misses);
  assert.equal(later.prEvidenceCheckpoint.observed[0].throughAttempt, 2);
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
