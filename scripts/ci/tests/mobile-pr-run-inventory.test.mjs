import assert from 'node:assert/strict';
import test from 'node:test';
import { createPrMissEvidenceReader, mergePrMissCheckpoints } from '../mobile-pr-miss-evidence.mjs';
import {
  PR_ANCHOR,
  PR_MISSED,
  PR_REPOSITORY,
  prEvidenceSetup as setup,
} from './mobile-pr-evidence-fixture.mjs';

test('a malformed checkpoint cannot be silently rebuilt as a clean current state', async () => {
  const { github, read } = setup();
  github.add(5001, { failed: [PR_MISSED] });
  const first = await read();
  const malformed = {
    ...first.checkpoint,
    observed: [{ ...first.checkpoint.observed[0], headSha: 'f'.repeat(40) }],
  };
  assert.equal((await read({ checkpoint: malformed })).complete, false);
  assert.equal(mergePrMissCheckpoints([first.checkpoint, malformed]), null);
  assert.equal(
    (await read({ anchor: { ...PR_ANCHOR, reviewedThrough: 'invalid' } })).complete,
    false,
  );
});

test('complete pagination across GitHub filtered query limits does not forget the oldest relevant miss', async () => {
  const { github, read } = setup();
  github.add(10, { failed: [PR_MISSED], createdAt: '2026-12-28T00:00:00Z' });
  // Populate actual metadata only for previously reviewed, completed fixture runs.
  const reviewed = github.add(11, {
    createdAt: '2026-12-25T00:00:00Z',
    updatedAt: '2026-12-26T00:00:00Z',
  }).run;
  for (let id = 12; id < 1014; id += 1)
    github.runs.push({
      ...reviewed,
      id,
      created_at: id < 600 ? '2026-12-25T00:00:00Z' : '2026-12-26T00:00:00Z',
    });
  const result = await read();
  assert.equal(result.complete, true);
  assert.equal(result.checkpoint.observed.length, 1004);
  assert.equal(result.misses[0].runId, 10);
  assert.ok(github.calls.some((call) => call.includes('page=2')));
});

test('failed-job retry can use the exact inherited selection plan, not another current attempt', async () => {
  const inherited = setup();
  const { run } = inherited.github.add(5002);
  const first = await inherited.read();
  inherited.github.addAttempt(run, 2, { failed: [PR_MISSED] });
  inherited.github.artifacts.delete(`${run.id}/ci-mobile-plan-${run.id}-2`);
  inherited.github.jobs.set(
    `${run.id}/2`,
    inherited.github.jobs.get(`${run.id}/2`).filter((job) => job.name !== 'Select Unit Test scope'),
  );
  const second = await inherited.read({ checkpoint: first.checkpoint });
  assert.equal(second.complete, true);
  assert.equal(second.misses[0].attempt, 2);
  assert.equal(second.checkpoint.observed[0].throughAttempt, 2);

  const repeated = setup();
  const { run: current } = repeated.github.add(5002);
  const earlier = await repeated.read();
  repeated.github.addAttempt(current, 2, { failed: [PR_MISSED] });
  repeated.github.artifacts.delete(`${current.id}/ci-mobile-plan-${current.id}-2`);
  // This selection job really ran again, so the previous plan cannot stand in for it.
  const unknown = await repeated.read({ checkpoint: earlier.checkpoint });
  assert.equal(unknown.complete, false);
  assert.deepEqual(unknown.checkpoint, earlier.checkpoint);
});

test('partial pagination cannot mint a verified frontier', async () => {
  const { github } = setup();
  const reviewed = github.add(10, {
    createdAt: '2026-12-25T00:00:00Z',
    updatedAt: '2026-12-26T00:00:00Z',
  }).run;
  for (let id = 11; id < 120; id += 1) github.runs.push({ ...reviewed, id });
  const readJson = async (path) => {
    const value = await github.readJson(path);
    if (path.includes('unit-test.yml/runs') && path.includes('page=2'))
      return { ...value, workflow_runs: value.workflow_runs.slice(1) };
    return value;
  };
  const read = createPrMissEvidenceReader({ repository: PR_REPOSITORY, ...github, readJson });
  const result = await read({ anchor: PR_ANCHOR });
  assert.equal(result.complete, false);
  assert.deepEqual(result.checkpoint.observed, []);
  assert.equal(
    (await read({ anchor: { ...PR_ANCHOR, reviewedThrough: '2026-12-31T00:00:00Z' } })).complete,
    false,
  );
});

test('an incomplete report cannot substitute missing or corrupt full producer evidence', async () => {
  for (const mode of ['missing-lane', 'duplicate-path', 'missing-shadow-producer']) {
    const { github, read } = setup();
    const { run } = github.add(5002, { incomplete: true, failed: [PR_MISSED] });
    const lane = `ci-unit-component-mobile-5-${run.id}-1`;
    if (mode === 'missing-lane') github.artifacts.delete(`${run.id}/${lane}`);
    else if (mode === 'duplicate-path') {
      const shard = github.files.get(`${run.id}/${lane}/jest-sanitized.json`);
      shard.passedTests[0] = shard.passedTests[1];
    } else
      github.jobs.set(
        `${run.id}/1`,
        github.jobs
          .get(`${run.id}/1`)
          .filter((job) => !job.name.includes('Mobile shadow selection pilot')),
      );
    const result = await read();
    assert.equal(result.complete, false, mode);
    assert.deepEqual(result.checkpoint.observed, []);
  }
});
