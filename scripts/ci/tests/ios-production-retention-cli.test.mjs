import assert from 'node:assert/strict';
import test from 'node:test';
import {
  inspectAndPlanWithConsistencyRetry,
  isApplyAllowedInEnvironment,
} from '../ios-production-retention-cli.mjs';
import {
  FAKE_TOKEN,
  REPO,
  makeCacheEntry,
  makeSnapshot as snapOf,
  runRetentionCli as runCli,
  toApiCacheRow,
  withMockRetentionServer,
} from './fixtures/ios-production-retention.mjs';

const oldA = makeCacheEntry({
  id: 10,
  digit: '1',
  createdAt: '2026-12-18T00:00:00Z',
  sizeInBytes: 1_000,
});
const oldB = makeCacheEntry({
  id: 11,
  digit: '2',
  createdAt: '2026-12-19T00:00:00Z',
  sizeInBytes: 1_100,
});
const newest = makeCacheEntry({
  id: 12,
  digit: '3',
  createdAt: '2026-12-20T00:00:00Z',
  sizeInBytes: 1_200,
});
const defaultEntries = [oldA, oldB, newest];

test('eventual consistency retry recovers briefly delayed keys and stays fail-closed otherwise', async () => {
  const sleeps = [];
  let attempt = 0;
  const recovered = await inspectAndPlanWithConsistencyRetry({
    repository: REPO,
    token: FAKE_TOKEN,
    apiUrl: 'https://api.github.com',
    fullInventory: false,
    context: {
      saveOutcome: 'success',
      receiptOutcome: 'success',
      expectedRetainedKey: newest.key,
    },
    maxRetries: 2,
    retryDelayMs: 5,
    sleepImpl: async (ms) => sleeps.push(ms),
    inspectImpl: async () => (
      (attempt += 1),
      snapOf(attempt === 1 ? [oldA, oldB] : defaultEntries)
    ),
  });
  assert.equal(recovered.consistencyRetries, 1);
  assert.equal(recovered.plan.blocked, false);
  assert.equal(recovered.plan.retained.id, 12);
  assert.deepEqual(sleeps, [5]);

  let alwaysStaleCalls = 0;
  const stale = await inspectAndPlanWithConsistencyRetry({
    repository: REPO,
    token: FAKE_TOKEN,
    apiUrl: 'https://api.github.com',
    fullInventory: false,
    context: {
      saveOutcome: 'success',
      receiptOutcome: 'success',
      expectedRetainedKey: newest.key,
    },
    maxRetries: 2,
    retryDelayMs: 5,
    sleepImpl: async () => {},
    inspectImpl: async () => ((alwaysStaleCalls += 1), snapOf([oldA, oldB])),
  });
  assert.equal(alwaysStaleCalls, 3);
  assert.equal(stale.consistencyRetries, 2);
  assert.equal(stale.plan.blocked, true);
  assert.equal(stale.plan.reason, 'expected_retained_key_not_newest');

  let activeBlockCalls = 0;
  const noRetryOnActive = await inspectAndPlanWithConsistencyRetry({
    repository: REPO,
    token: FAKE_TOKEN,
    apiUrl: 'https://api.github.com',
    fullInventory: false,
    context: {
      saveOutcome: 'success',
      receiptOutcome: 'success',
      expectedRetainedKey: newest.key,
    },
    maxRetries: 2,
    retryDelayMs: 5,
    sleepImpl: async () => {},
    inspectImpl: async () => (
      (activeBlockCalls += 1),
      snapOf(
        [oldA, oldB],
        [{ id: 1, path: '.github/workflows/e2e-test.yml', status: 'in_progress' }],
      )
    ),
  });
  assert.equal(activeBlockCalls, 1);
  assert.equal(noRetryOnActive.consistencyRetries, 0);
  assert.equal(noRetryOnActive.plan.reason, 'active_runs_present');
});

test('non-main workflow_dispatch, PR events, and fork repos cannot authorize --apply', async () => {
  const disallowed = [
    {
      GITHUB_ACTIONS: 'true',
      GITHUB_EVENT_NAME: 'workflow_dispatch',
      GITHUB_REF: 'refs/heads/work/ci-4275',
    },
    {
      GITHUB_ACTIONS: 'false',
      GITHUB_EVENT_NAME: 'workflow_dispatch',
      GITHUB_REF: 'refs/heads/work/ci-4275',
    },
    { GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'pull_request', GITHUB_REF: 'refs/heads/main' },
    {
      GITHUB_ACTIONS: 'true',
      GITHUB_EVENT_NAME: 'pull_request_target',
      GITHUB_REF: 'refs/heads/main',
    },
    {
      GITHUB_ACTIONS: 'true',
      GITHUB_EVENT_NAME: 'workflow_dispatch',
      GITHUB_REF: 'refs/heads/main',
      OROT_PRODUCTION_REPOSITORY_FORK: 'true',
    },
  ];
  for (const env of disallowed) assert.equal(isApplyAllowedInEnvironment(env), false);
  assert.equal(
    isApplyAllowedInEnvironment({
      GITHUB_ACTIONS: 'true',
      GITHUB_EVENT_NAME: 'workflow_dispatch',
      GITHUB_REF: 'refs/heads/main',
      OROT_PRODUCTION_REPOSITORY_FORK: 'false',
    }),
    true,
  );
  await withMockRetentionServer(
    { cacheRows: defaultEntries.map(toApiCacheRow) },
    async (apiUrl, deleted) => {
      const blocked = await runCli(['--apply'], {
        GITHUB_TOKEN: FAKE_TOKEN,
        GITHUB_REPOSITORY: REPO,
        GITHUB_API_URL: apiUrl,
        GITHUB_ACTIONS: 'true',
        GITHUB_EVENT_NAME: 'workflow_dispatch',
        GITHUB_REF: 'refs/heads/work/ci-4275',
      });
      assert.equal(blocked.status, 0);
      assert.match(blocked.stdout, /apply_reason=apply_disallowed_for_event_or_ref/);
      assert.deepEqual(deleted, []);
    },
  );
});
