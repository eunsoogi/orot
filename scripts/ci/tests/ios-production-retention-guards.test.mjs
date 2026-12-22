import assert from 'node:assert/strict';
import test from 'node:test';
import { planProductionCacheRetention } from '../ios-production-retention.mjs';
import { applyProductionCacheRetention } from '../ios-production-retention-apply.mjs';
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
const planOf = (snapshot) =>
  planProductionCacheRetention({ expectedRepository: REPO, ...snapshot });
const okResp = (status = 204) => ({ ok: status >= 200 && status < 300, status });

test('TOCTOU recheck queries active runs before every DELETE and stops fail-closed', async () => {
  const snapshot = snapOf(defaultEntries);
  const plan = planOf(snapshot);
  const deleteCalls = [];
  let checkCount = 0;

  const blockedFirst = await applyProductionCacheRetention({
    expectedRepository: REPO,
    snapshot,
    plan,
    token: FAKE_TOKEN,
    fetchImpl: async (url) => (deleteCalls.push(url), okResp()),
    recheckActiveRuns: async () => ({
      complete: true,
      runs: [{ id: 700, path: '.github/workflows/e2e-test.yml', status: 'in_progress' }],
      incompleteReason: null,
    }),
  });
  assert.deepEqual(deleteCalls, []);
  assert.deepEqual(
    [
      blockedFirst.reason,
      blockedFirst.remainingIds,
      blockedFirst.partialDelete,
      blockedFirst.hadError,
    ],
    ['active_runs_started_before_delete', [11, 10], false, false],
  );
  assert.equal(blockedFirst.recheckBlockingRuns.length, 1);

  const blockedMid = await applyProductionCacheRetention({
    expectedRepository: REPO,
    snapshot,
    plan,
    token: FAKE_TOKEN,
    fetchImpl: async (url) => (deleteCalls.push(url), okResp()),
    recheckActiveRuns: async () => {
      checkCount += 1;
      return checkCount === 1
        ? { complete: true, runs: [], incompleteReason: null }
        : {
            complete: true,
            runs: [
              {
                id: 701,
                path: '.github/workflows/ios-production-validation.yml',
                status: 'queued',
              },
            ],
            incompleteReason: null,
          };
    },
  });
  assert.equal(deleteCalls.length, 1);
  assert.deepEqual(
    [
      blockedMid.deletedIds,
      blockedMid.remainingIds,
      blockedMid.partialDelete,
      blockedMid.reason,
      blockedMid.hadError,
    ],
    [[11], [10], true, 'active_runs_started_before_delete', false],
  );

  const recheckErr = await applyProductionCacheRetention({
    expectedRepository: REPO,
    snapshot,
    plan,
    token: FAKE_TOKEN,
    fetchImpl: async () => okResp(),
    recheckActiveRuns: async () => {
      throw new Error(`network down Bearer ${FAKE_TOKEN}`);
    },
  });
  assert.equal(recheckErr.reason, 'active_runs_recheck_failed');
  assert.equal(recheckErr.hadError, true);
  assert.deepEqual(recheckErr.remainingIds, [11, 10]);
  assert.ok(!JSON.stringify(recheckErr).includes(FAKE_TOKEN));

  let incompleteDeletes = 0;
  const recheckIncomplete = await applyProductionCacheRetention({
    expectedRepository: REPO,
    snapshot,
    plan,
    token: FAKE_TOKEN,
    fetchImpl: async () => ((incompleteDeletes += 1), okResp()),
    recheckActiveRuns: async () => ({
      complete: false,
      runs: [],
      incompleteReason: 'queued:pagination_limit_exceeded',
    }),
  });
  assert.equal(incompleteDeletes, 0);
  assert.equal(recheckIncomplete.reason, 'active_runs_recheck_incomplete');
  assert.equal(recheckIncomplete.hadError, true);

  await withMockRetentionServer(
    {
      cacheRows: defaultEntries.map(toApiCacheRow),
      activeRuns: (status) =>
        status === 'in_progress'
          ? [
              {
                id: 900,
                path: '.github/workflows/e2e-test.yml',
                status: 'in_progress',
                repository: { full_name: REPO },
              },
            ]
          : [],
    },
    async (apiUrl, deleted) => {
      const res = await runCli(['--apply'], {
        GITHUB_TOKEN: FAKE_TOKEN,
        GITHUB_REPOSITORY: REPO,
        GITHUB_API_URL: apiUrl,
        GITHUB_ACTIONS: 'true',
        GITHUB_EVENT_NAME: 'schedule',
        GITHUB_REF: 'refs/heads/main',
        GITHUB_RUN_ID: '900',
        OROT_PRODUCTION_RECEIPT_OUTCOME: 'success',
        OROT_PRODUCTION_CACHE_SAVE_OUTCOME: 'success',
        OROT_PRODUCTION_CACHE_PRIMARY_KEY: newest.key,
      });
      assert.equal(res.status, 0);
      assert.deepEqual(deleted, [11, 10]);
    },
  );
});
