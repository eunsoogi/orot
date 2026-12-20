import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { matchHistory, fingerprint, verifyCompile, findCompile } from '../ios-compile-proof.mjs';

const commit = 'a'.repeat(40);
const now = Date.now();
const repo = { full_name: 'eunsoogi/orot' };
const success = { status: 'completed', conclusion: 'success' };
const run = {
  ...success,
  id: 12,
  run_attempt: 1,
  workflow_id: 454396073,
  path: '.github/workflows/ios-compile.yml',
  head_sha: commit,
  head_branch: 'main',
  event: 'push',
  created_at: new Date(now).toISOString(),
  repository: repo,
  head_repository: repo,
};
const job = {
  ...success,
  run_id: 12,
  run_attempt: 1,
  head_sha: commit,
  runner_id: 3,
  labels: ['xcode-27'],
  name: 'Compile OrotMobile for iOS',
  steps: ['Compile the app target without signing', 'Verified 27B52-24B8118-arm64'].map((name) => ({
    ...success,
    name,
  })),
};
function check(source = {}, build = {}, current = {}) {
  return verifyCompile(
    { ...run, ...source },
    commit,
    async (path) => {
      if (path === 'runs/12') return { ...run, ...current };
      assert.equal(path, 'runs/12/attempts/1/jobs');
      return { jobs: [{ ...job, ...build }], total_count: 1 };
    },
    now,
  );
}
test('only a successful real build on the exact trusted revision can prove a compile', async () => {
  assert.equal(await check(), true);
  assert.equal(await check({}, { conclusion: 'skipped' }), 'skipped');
  for (const change of [
    { head_repository: { full_name: 'fork/orot' } },
    { head_sha: 'b'.repeat(40) },
    { event: 'pull_request' },
    { head_branch: 'other' },
    { workflow_id: 1 },
    { path: 'other' },
    { created_at: new Date(now - 86400000).toISOString() },
    { conclusion: 'failure' },
  ])
    assert.equal(await check(change), false);
  for (const change of [
    { run_attempt: 2 },
    { runner_id: null },
    { steps: job.steps.slice(0, 1) },
    { steps: job.steps.slice(1) },
    { conclusion: 'cancelled' },
    { conclusion: 'timed_out' },
    { conclusion: 'failure' },
  ])
    assert.equal(await check({}, change), false);
  assert.equal(await check({}, {}, { run_attempt: 2 }), false);
  assert.equal(await check({}, {}, { status: 'queued' }), false);
});
test('manual runs, releases, reruns and missing toolchain pins never use proof', async () => {
  const env = {
    GITHUB_EVENT_NAME: 'push',
    GITHUB_REF: 'refs/heads/main',
    GITHUB_REPOSITORY: repo.full_name,
    GITHUB_RUN_ATTEMPT: '1',
    IOS_COMPILE_REUSE: '27B52-24B8118-arm64',
    GITHUB_SHA: commit,
  };
  for (const change of [
    { GITHUB_EVENT_NAME: 'workflow_dispatch' },
    { GITHUB_REF: 'refs/tags/release' },
    { GITHUB_RUN_ATTEMPT: '2' },
    { IOS_COMPILE_REUSE: '' },
  ])
    assert.equal(
      await findCompile(
        { ...env, ...change },
        { after: commit, before: commit, forced: false, created: false, deleted: false },
      ),
      false,
    );
});
test('fingerprint reads a complete checked out revision and rejects ambiguous refs', () => {
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  assert.match(fingerprint(head), /^[a-f0-9]{64}$/);
  assert.throws(() => fingerprint('HEAD'));
});

test('out-of-order deliveries follow the target parent, never the latest successful branch tip', async () => {
  const later = { ...run, head_sha: 'b'.repeat(40), id: 20 };
  const read = async (path) => (path === 'runs/12' ? run : { jobs: [job], total_count: 1 });
  const match = (runs, key, lookup = read) =>
    matchHistory([commit], runs, 'same', lookup, now, () => key);
  assert.equal(await match([later, run], 'same'), true);
  assert.equal(await match([later], 'same'), false);
  assert.equal(await match([run], 'changed'), false);
  assert.equal(await match([run, run], 'same'), false);
  await assert.rejects(
    match([run], 'same', async () => {
      throw new Error('unavailable');
    }),
    /unavailable/,
  );
});
