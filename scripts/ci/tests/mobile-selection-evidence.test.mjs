import assert from 'node:assert/strict';
import test from 'node:test';
import { BASE, HEAD, inputsFixture, testPath } from './mobile-selection-fixtures.mjs';
import { decide, hosted, mainRun, qualify } from './mobile-selection-hosted-fixture.mjs';

const ALPHA = testPath('alpha');

test('reuse accepts only a finished, successful run of the same pull request', async () => {
  // A direct file reader still runs, so the selected job is never empty.
  const inputs = inputsFixture({ fileReaders: [testPath('beta')] });
  const prior = { schemaVersion: 1, runId: 3, headSha: HEAD, prNumber: 7, passed: inputs.digests };
  const run = {
    event: 'pull_request',
    head_branch: 'work/topic',
    head_sha: HEAD,
    pull_requests: [{ number: 7 }],
  };
  const actionFor = async (runOverrides = {}, recordOverrides = {}) => {
    const github = hosted();
    const qualification = qualify();
    await mainRun(github, 1);
    await mainRun(github, 2, { qualification });
    github.add(
      { ...run, ...runOverrides },
      { 'ci-mobile-pass-evidence-$RUN-1': { ...prior, ...recordOverrides } },
    );
    return (await decide(github, qualification, { inputs })).tests[ALPHA].action;
  };
  assert.equal(await actionFor(), 'reuse');
  const fork = { full_name: 'someone/orot', fork: true };
  for (const overrides of [
    { head_repository: fork },
    { repository: fork },
    { event: 'push' },
    { event: 'workflow_dispatch' },
    { path: '.github/workflows/other.yml' },
    { status: 'in_progress', conclusion: null },
    { conclusion: 'failure' },
    { conclusion: 'cancelled' },
    { conclusion: 'timed_out' },
    { pull_requests: [{ number: 8 }] },
    { pull_requests: [] },
    { created_at: '2020-01-01T00:00:00Z' },
    // The latest attempt has no record of its own, so an older attempt is not enough.
    { run_attempt: 2 },
    { id: 5000 },
  ])
    assert.equal(await actionFor(overrides), 'run', JSON.stringify(overrides));
  for (const record of [
    { runId: 99 },
    { headSha: BASE },
    { prNumber: 8 },
    { schemaVersion: 2 },
    { passed: { [ALPHA]: 'pass' } },
    { passed: null },
  ])
    assert.equal(await actionFor({}, record), 'run', JSON.stringify(record));
});
