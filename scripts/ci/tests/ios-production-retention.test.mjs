import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ACTIVE_RUN_STATUSES,
  PRODUCTION_CACHE_REF,
  isManagedProductionCacheKey,
  parseTimestampMs,
  planProductionCacheRetention,
  supersededProductionCaches,
} from '../ios-production-retention.mjs';
import { REPO, makeCacheEntry as makeEntry } from './fixtures/ios-production-retention.mjs';

const older = makeEntry({ id: 10, digit: '1', createdAt: 1_000, sizeInBytes: 1_100 });
const middle = makeEntry({ id: 11, digit: '2', createdAt: 2_000, sizeInBytes: 1_200 });
const newer = makeEntry({ id: 12, digit: '3', createdAt: 3_000, sizeInBytes: 1_300 });
const emptyRuns = { complete: true, runs: [] };
const run = (id, path, status = 'queued', repository = REPO) => ({ id, path, status, repository });
const plan = (entries, overrides = {}) =>
  planProductionCacheRetention({
    expectedRepository: REPO,
    inventory: { complete: true, repository: REPO, entries },
    activeRuns: emptyRuns,
    ...overrides,
  });

test('keeps only the newest usable main cache and preserves unrelated caches', () => {
  const unrelated = [
    ['node-cache-macOS-arm64-pnpm-abc', PRODUCTION_CACHE_REF, 500],
    ['node-cache-Linux-x64-pnpm-def', PRODUCTION_CACHE_REF, 400],
    ['tsbuildinfo-Linux-X64-node-22.23.2-ghi', 'refs/pull/4281/merge', 300],
    ['orot-quality-tools-Linux-X64-jkl', PRODUCTION_CACHE_REF, 200],
    ['orot-onnx-swiftpm-archives-v1-mno', PRODUCTION_CACHE_REF, 100],
    ['orot-pnpm-cache-Linux-pqr', PRODUCTION_CACHE_REF, 50],
    ['orot-ios-dependency-v1-stu', PRODUCTION_CACHE_REF, 600],
  ].map(([k, ref, sizeInBytes], idx) => ({ id: 20 + idx, key: k, ref, sizeInBytes }));
  const branch = makeEntry({ id: 27, digit: '9', ref: 'refs/pull/4281/merge', sizeInBytes: 700 });
  const r = plan([middle, ...unrelated, branch, newer, older]);

  assert.equal(r.mode, 'dry-run');
  assert.equal(r.deletionAuthorized, false);
  assert.equal(r.blocked, false);
  assert.equal(r.reason, 'dry_run_candidates_identified');
  assert.equal(r.retained.id, 12);
  assert.deepEqual(r.evictIds, [11, 10]);
  assert.equal(r.outOfScopeCount, 1);
  assert.equal(r.outOfScopeBytes, 700);
  assert.deepEqual(r.storage, {
    observedTotalBytes: 6_450,
    observedTotalCount: 11,
    managedCount: 3,
    managedBytesBefore: 3_600,
    outOfScopeCount: 1,
    outOfScopeBytes: 700,
    retainedBytes: 1_300,
    reclaimableBytes: 2_300,
    projectedManagedBytesAfter: 1_300,
    projectedTotalBytesAfter: 4_150,
    preservedUnrelatedCount: 7,
    preservedUnrelatedBytes: 2_150,
  });
  assert.equal(
    r.storage.managedBytesBefore + r.storage.outOfScopeBytes + r.storage.preservedUnrelatedBytes,
    r.storage.observedTotalBytes,
  );
});

test('single entry and empty inventory evict nothing', () => {
  const single = plan([older]);
  assert.equal(single.reason, 'already_bounded');
  assert.equal(single.retained.id, 10);
  assert.deepEqual(single.evictIds, []);
  const empty = plan([]);
  assert.equal(empty.reason, 'no_managed_entries');
  assert.equal(empty.retained, null);
  assert.equal(
    plan([], { expectedRetainedKey: newer.key }).reason,
    'expected_retained_key_missing',
  );
});

test('concurrent saves and overtaken expected retained keys fail closed', () => {
  const tied = plan([older, makeEntry({ id: 13, digit: '4', createdAt: 3_000 }), newer]);
  assert.equal(tied.blocked, true);
  assert.equal(tied.reason, 'concurrent_save_timestamp_tie');
  assert.deepEqual(tied.evictIds, []);
  const overtaken = plan([older, newer], { expectedRetainedKey: older.key });
  assert.equal(overtaken.reason, 'expected_retained_key_not_newest');
  assert.deepEqual(overtaken.evictIds, []);
});

test('partial builds and malformed keys preserve the last valid build', () => {
  const cases = [
    [{ ...newer, usable: false }, 'unusable_partial_build'],
    [{ ...newer, sizeInBytes: 0 }, 'partial_empty_cache'],
    [{ ...newer, key: 'orot-ios-production-v1-partial' }, 'malformed_managed_key'],
    [
      { ...newer, key: newer.key.replace(`-source-${'3'.repeat(64)}`, '') },
      'malformed_managed_key',
    ],
    [{ ...newer, createdAt: '2026-12-20T00:00:00' }, 'invalid_created_at'],
    [{ ...newer, id: 0 }, 'invalid_cache_id'],
  ];
  for (const [bad, expected] of cases) {
    const r = plan([older, bad]);
    assert.equal(r.blocked, true, expected);
    assert.equal(r.reason, expected);
    assert.deepEqual(r.evictIds, []);
    assert.equal(r.storage.reclaimableBytes, 0);
  }
  assert.equal(isManagedProductionCacheKey(newer.key), true);
  assert.equal(isManagedProductionCacheKey('orot-ios-production-v1-partial'), false);
  const iso = '2026-12-20T21:31:57.674787Z';
  assert.equal(parseTimestampMs(iso), Date.parse(iso));
  assert.equal(parseTimestampMs('2026-12-20T21:31:57'), null);
});

test('upload failures and incomplete validation preserve the last good build', () => {
  for (const bad of [{ upload: 'failed' }, { upload: 'pending' }]) {
    const r = plan([older, { ...newer, ...bad }]);
    assert.equal(r.reason, 'upload_not_succeeded');
    assert.deepEqual(r.evictIds, []);
  }
  assert.equal(plan([older, newer], { saveOutcome: 'failure' }).reason, 'upload_failed');
  assert.equal(plan([older, newer], { saveOutcome: 'cancelled' }).reason, 'upload_failed');
  assert.equal(plan([older, newer], { saveOutcome: 'skipped' }).reason, 'save_not_verified');
  assert.equal(plan([older, newer], { receiptOutcome: 'failure' }).reason, 'validation_incomplete');
  assert.equal(
    plan([older, newer], { receiptOutcome: 'cancelled' }).reason,
    'validation_incomplete',
  );
});

test('active readers, consumer runs, and unknown workflows block until drained', () => {
  assert.equal(plan([{ ...older, active: true }, newer]).reason, 'active_reader_or_writer');
  assert.equal(plan([older, { ...newer, active: true }]).reason, 'active_reader_or_writer');
  for (const status of ACTIVE_RUN_STATUSES) {
    const r = plan([older, newer], {
      activeRuns: { complete: true, runs: [run(500, '.github/workflows/e2e-test.yml', status)] },
    });
    assert.equal(r.reason, 'active_runs_present', status);
    assert.deepEqual(r.evictIds, []);
  }
  const prod = plan([older, newer], {
    activeRuns: {
      complete: true,
      runs: [run(501, '.github/workflows/ios-production-validation.yml')],
    },
  });
  assert.equal(prod.blockingRuns[0].kind, 'consumer');
  const unknown = plan([older, newer], {
    activeRuns: {
      complete: true,
      runs: [run(502, '.github/workflows/new-unclassified.yml', 'in_progress')],
    },
  });
  assert.equal(unknown.blockingRuns[0].kind, 'unknown_workflow');
  const nonConsumer = plan([older, newer], {
    activeRuns: {
      complete: true,
      runs: [
        run(503, '.github/workflows/code-quality.yml'),
        run(504, '.github/workflows/policy-check.yml'),
        run(505, '.github/workflows/unit-test.yml', 'in_progress'),
      ],
    },
  });
  assert.equal(nonConsumer.blocked, false);
  assert.equal(nonConsumer.nonConsumerActiveRuns.length, 3);
  assert.deepEqual(nonConsumer.evictIds, [10]);
  const selfOk = plan([older, newer], {
    currentRunId: '600',
    saveOutcome: 'success',
    receiptOutcome: 'success',
    expectedRetainedKey: newer.key,
    activeRuns: {
      complete: true,
      runs: [run(600, '.github/workflows/e2e-test.yml', 'in_progress')],
    },
  });
  const daily = '.github/workflows/integration-test.yml';
  const dailySelf = { complete: true, runs: [run(600, daily, 'in_progress')] };
  const cleanup = { currentRunId: '600', saveOutcome: 'success', receiptOutcome: 'success' };
  const dailyOk = plan([older, newer], {
    ...cleanup,
    expectedRetainedKey: newer.key,
    activeRuns: dailySelf,
  });
  assert.deepEqual([dailyOk.blocked, dailyOk.evictIds], [false, [10]]);
  assert.equal(
    plan([older, newer], { ...cleanup, currentRunId: '1', activeRuns: dailySelf }).blocked,
    true,
  );
  assert.equal(selfOk.blocked, false);
  assert.equal(selfOk.selfRuns.length, 1);
  assert.deepEqual(selfOk.evictIds, [10]);
  const selfAndOther = plan([older, newer], {
    currentRunId: '600',
    saveOutcome: 'success',
    receiptOutcome: 'success',
    activeRuns: {
      complete: true,
      runs: [
        run(600, '.github/workflows/e2e-test.yml', 'in_progress'),
        run(601, '.github/workflows/e2e-test.yml'),
      ],
    },
  });
  assert.equal(selfAndOther.blocked, true);
});

test('missing, incomplete, unowned, or duplicate inventories fail closed', () => {
  assert.deepEqual(supersededProductionCaches(null), []);
  assert.equal(
    planProductionCacheRetention({ expectedRepository: '', inventory: null }).reason,
    'invalid_expected_repository',
  );
  assert.equal(
    plan([older, newer], {
      inventory: { complete: false, repository: REPO, entries: [older, newer] },
    }).reason,
    'incomplete_inventory',
  );
  assert.equal(
    plan([older, newer], {
      inventory: { complete: true, repository: 'fork/orot', entries: [older, newer] },
    }).reason,
    'unowned_repository',
  );
  assert.equal(
    plan([older, newer], { activeRuns: { complete: false, runs: [] } }).reason,
    'incomplete_active_runs',
  );
  assert.equal(plan([older, { ...newer, owned: false }]).reason, 'unverified_ownership');
  assert.equal(plan([older, { ...newer, repository: 'fork/orot' }]).reason, 'unverified_ownership');
  assert.equal(plan([older, { ...newer, id: 10 }]).reason, 'duplicate_cache_id');
  assert.deepEqual(
    supersededProductionCaches(
      { complete: true, repository: REPO, entries: [older, newer] },
      { activeRuns: emptyRuns },
    ),
    [10],
  );
});
