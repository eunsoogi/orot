import assert from 'node:assert/strict';
import test from 'node:test';
import { planProductionCacheRetention } from '../ios-production-retention.mjs';
import { formatRetentionLogLine } from '../ios-production-retention-api.mjs';
import {
  applyProductionCacheRetention,
  collectSafeDeletionTargets,
} from '../ios-production-retention-apply.mjs';
import {
  FAKE_TOKEN,
  REPO,
  makeCacheEntry,
  makeSnapshot as snapOf,
  noActiveRunsRecheck,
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
const apply = (snapshot, plan, fetchImpl, extra = {}) =>
  applyProductionCacheRetention({
    expectedRepository: REPO,
    snapshot,
    plan,
    token: FAKE_TOKEN,
    fetchImpl,
    recheckActiveRuns: noActiveRunsRecheck,
    ...extra,
  });
const isSafe = (snapshot, plan) =>
  collectSafeDeletionTargets({ expectedRepository: REPO, snapshot, plan }).allowed;
const okResp = (status = 204) => ({ ok: status >= 200 && status < 300, status });

test('apply deletes only superseded main caches and preserves the retained entry', async () => {
  const snapshot = snapOf(defaultEntries);
  const plan = planOf(snapshot);
  const calls = [];
  const res = await apply(snapshot, plan, async (u, i) => (calls.push([i.method, u]), okResp()));
  assert.deepEqual(calls, [
    ['DELETE', `https://api.github.com/repos/${REPO}/actions/caches/11`],
    ['DELETE', `https://api.github.com/repos/${REPO}/actions/caches/10`],
  ]);
  assert.deepEqual(
    [
      res.deletedIds,
      res.remainingIds,
      res.partialDelete,
      res.reclaimedBytes,
      res.reason,
      res.hadError,
    ],
    [[11, 10], [], false, 2_100, 'applied', false],
  );
  const log = formatRetentionLogLine(plan, res);
  assert.match(
    log,
    /mode=apply deletion_authorized=true .*deleted_count=2 .*remaining_count=0 partial_delete=false reclaimed_bytes=2100/,
  );
  assert.ok(!log.includes(FAKE_TOKEN));
});

test('apply performs zero DELETE calls when blocked or any hard guard fails', async () => {
  let deleteCalls = 0;
  const spy = async () => ((deleteCalls += 1), okResp());
  for (const snapshot of [
    snapOf([oldA, { ...newest, usable: false }]),
    snapOf([oldA, { ...newest, active: true }]),
    snapOf(
      [oldA, newest],
      [{ id: 1, path: '.github/workflows/e2e-test.yml', status: 'in_progress' }],
    ),
    snapOf([oldA, newest], [{ id: 2, path: '.github/workflows/unknown.yml', status: 'queued' }]),
  ]) {
    assert.equal((await apply(snapshot, planOf(snapshot), spy)).deletionAuthorized, false);
  }
  const cleanSnap = snapOf(defaultEntries);
  const cleanPlan = planOf(cleanSnap);
  for (const bad of [
    { ...cleanPlan, retained: null },
    { ...cleanPlan, blockingRuns: [{ id: 9 }] },
    { ...cleanPlan, evict: [newest] },
    { ...cleanPlan, evict: [{ ...oldA, key: 'node-cache-macOS-arm64-pnpm-x' }] },
    { ...cleanPlan, evict: [{ ...oldA, ref: 'refs/pull/4285/merge' }] },
    { ...cleanPlan, evict: [{ ...oldA, owned: false }] },
    { ...cleanPlan, evict: [{ ...oldA, key: 'orot-ios-production-v1-partial' }] },
  ]) {
    assert.equal(isSafe(cleanSnap, bad), false);
  }
  assert.equal(
    isSafe(snapOf([oldA, newest], [], { incompleteReason: 'total_count_mismatch' }), cleanPlan),
    false,
  );
  assert.equal(
    isSafe(
      snapOf([oldA, newest], [], {}, { incompleteReason: 'queued:pagination_limit_exceeded' }),
      cleanPlan,
    ),
    false,
  );
  assert.equal(deleteCalls, 0);
});

test('apply handles 404 safely, stops fail-closed on 403 and 500, and logs partial deletes', async () => {
  const snapshot = snapOf(defaultEntries);
  const plan = planOf(snapshot);
  const evicted = await apply(snapshot, plan, async (url) =>
    okResp(url.endsWith('/11') ? 404 : 204),
  );
  assert.deepEqual(
    [evicted.alreadyEvictedIds, evicted.deletedIds, evicted.reason, evicted.hadError],
    [[11], [10], 'applied_with_already_evicted', false],
  );
  let attempts403 = 0;
  const denied = await apply(snapshot, plan, async () => ((attempts403 += 1), okResp(403)));
  assert.deepEqual(
    [attempts403, denied.reason, denied.remainingIds, denied.partialDelete, denied.hadError],
    [1, 'apply_permission_denied', [10], false, true],
  );
  let attempts500 = 0;
  const serverErr = await apply(snapshot, plan, async () => ((attempts500 += 1), okResp(500)));
  assert.deepEqual(
    [
      attempts500,
      serverErr.reason,
      serverErr.failedIds,
      serverErr.remainingIds,
      serverErr.partialDelete,
      serverErr.hadError,
    ],
    [1, 'apply_server_error', [11], [10], false, true],
  );
  const partial500 = await apply(snapshot, plan, async (url) =>
    okResp(url.endsWith('/11') ? 204 : 500),
  );
  assert.deepEqual(
    [
      partial500.deletedIds,
      partial500.failedIds,
      partial500.remainingIds,
      partial500.partialDelete,
      partial500.reason,
      partial500.hadError,
    ],
    [[11], [10], [], true, 'apply_partial_failure', true],
  );
  assert.match(
    formatRetentionLogLine(plan, partial500),
    /partial_delete=true .*apply_reason=apply_partial_failure/,
  );
  assert.ok(!JSON.stringify({ denied, serverErr, partial500 }).includes(FAKE_TOKEN));
});

test('CLI gates --apply by event/ref and handles 403 and 500 in normal and diagnostic modes', async () => {
  await withMockRetentionServer(
    { cacheRows: defaultEntries.map(toApiCacheRow), deleteStatus: (id) => (id === 11 ? 404 : 204) },
    async (apiUrl, deleted) => {
      const base = { GITHUB_TOKEN: FAKE_TOKEN, GITHUB_REPOSITORY: REPO, GITHUB_API_URL: apiUrl };
      assert.equal((await runCli([], base)).status, 0);
      assert.deepEqual(deleted, []);
      const ok = await runCli(['--apply', '--diagnostic-only'], {
        ...base,
        GITHUB_ACTIONS: 'true',
        GITHUB_EVENT_NAME: 'schedule',
        GITHUB_REF: 'refs/heads/main',
        OROT_PRODUCTION_REPOSITORY_FORK: 'false',
        OROT_PRODUCTION_RECEIPT_OUTCOME: 'success',
        OROT_PRODUCTION_CACHE_SAVE_OUTCOME: 'success',
        OROT_PRODUCTION_CACHE_PRIMARY_KEY: newest.key,
      });
      assert.equal(ok.status, 0);
      assert.deepEqual(deleted, [11, 10]);
      assert.ok(!ok.stdout.includes(FAKE_TOKEN));
    },
  );
  for (const [status, expectedReason] of [
    [403, 'apply_permission_denied'],
    [500, 'apply_server_error'],
  ]) {
    await withMockRetentionServer(
      { cacheRows: defaultEntries.map(toApiCacheRow), deleteStatus: status },
      async (apiUrl) => {
        const base = { GITHUB_TOKEN: FAKE_TOKEN, GITHUB_REPOSITORY: REPO, GITHUB_API_URL: apiUrl };
        const diag = await runCli(['--apply', '--diagnostic-only'], base);
        assert.equal(diag.status, 0);
        assert.match(diag.stdout, new RegExp(`apply_reason=${expectedReason}`));
        assert.ok(!diag.stdout.includes(FAKE_TOKEN));
        const strict = await runCli(['--apply'], base);
        assert.equal(strict.status, 1);
        assert.match(strict.stderr, new RegExp(`${expectedReason}.*remaining=10`));
        assert.ok(!strict.stderr.includes(FAKE_TOKEN));
      },
    );
  }
});
