import assert from 'node:assert/strict';
import test from 'node:test';
import { planProductionCacheRetention } from '../ios-production-retention.mjs';
import {
  formatRetentionLogLine,
  inspectLiveProductionCaches,
  redactSecrets,
} from '../ios-production-retention-api.mjs';
import {
  FAKE_TOKEN,
  REPO,
  makeJsonResponse as response,
  makeProductionKey as makeKey,
} from './fixtures/ios-production-retention.mjs';

test('API inspector issues strictly GET requests, verifies pagination, and never leaks tokens', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, method: init?.method });
    if (url.endsWith('/actions/cache/usage')) {
      return response({
        full_name: REPO,
        active_caches_size_in_bytes: 2_500,
        active_caches_count: 3,
      });
    }
    if (url.includes('/actions/caches?')) {
      if (url.includes('page=2')) {
        return response({
          total_count: 2,
          actions_caches: [
            {
              id: 2,
              key: makeKey('2'),
              ref: 'refs/heads/main',
              created_at: '2026-12-20T01:00:00Z',
              size_in_bytes: 1_200,
            },
          ],
        });
      }
      return response(
        {
          total_count: 2,
          actions_caches: [
            {
              id: 1,
              key: makeKey('1'),
              ref: 'refs/heads/main',
              created_at: '2026-12-19T01:00:00Z',
              size_in_bytes: 1_000,
            },
          ],
        },
        { link: '<https://api.github.com/repos/eunsoogi/orot/actions/caches?page=2>; rel="next"' },
      );
    }
    return response({ total_count: 0, workflow_runs: [] });
  };

  const snapshot = await inspectLiveProductionCaches({
    repository: REPO,
    token: FAKE_TOKEN,
    fetchImpl,
  });
  assert.ok(calls.length > 0 && calls.every((call) => call.method === 'GET'));
  assert.equal(snapshot.inventory.complete, true);
  assert.equal(snapshot.inventory.entries.length, 2);
  assert.equal(snapshot.inventory.preservedUnrelatedCount, 1);
  assert.equal(snapshot.inventory.preservedUnrelatedBytes, 300);
  assert.equal(snapshot.activeRuns.complete, true);
  assert.equal(
    redactSecrets(`Bearer ${FAKE_TOKEN} ghp_secretABC123 github_pat_xyz987`),
    'Bearer [REDACTED] [REDACTED] [REDACTED]',
  );
  assert.ok(
    !formatRetentionLogLine({
      mode: 'dry-run',
      deletionAuthorized: false,
      blocked: false,
      reason: 'ok',
      retained: { id: 2, key: makeKey('2') },
      evictIds: [1],
      storage: { managedCount: 2, outOfScopeCount: 0, outOfScopeBytes: 0 },
    }).includes(FAKE_TOKEN),
  );
});

test('outOfScopeBytes keeps byte and count accounting exact for partial and full inventories', async () => {
  const mainRow = {
    id: 1,
    key: makeKey('1'),
    ref: 'refs/heads/main',
    created_at: '2026-12-20T00:00:00Z',
    size_in_bytes: 1_200,
  };
  const prRow = {
    id: 2,
    key: makeKey('2'),
    ref: 'refs/pull/4285/merge',
    created_at: '2026-12-20T01:00:00Z',
    size_in_bytes: 700,
  };
  const unrelatedRow = {
    id: 3,
    key: 'node-cache-Linux-x64-pnpm-abc',
    ref: 'refs/heads/main',
    created_at: '2026-12-20T02:00:00Z',
    size_in_bytes: 300,
  };
  const makeFetch = (full) => async (url) => {
    if (url.endsWith('/actions/cache/usage')) {
      return response({
        full_name: REPO,
        active_caches_size_in_bytes: 2_200,
        active_caches_count: 3,
      });
    }
    if (url.includes('/actions/caches?')) {
      const actions_caches = full ? [mainRow, prRow, unrelatedRow] : [mainRow, prRow];
      return response({ total_count: actions_caches.length, actions_caches });
    }
    return response({ total_count: 0, workflow_runs: [] });
  };
  for (const fullInventory of [false, true]) {
    const snap = await inspectLiveProductionCaches({
      repository: REPO,
      token: FAKE_TOKEN,
      fetchImpl: makeFetch(fullInventory),
      fullInventory,
    });
    const plan = planProductionCacheRetention({ expectedRepository: REPO, ...snap });
    const s = plan.storage;
    assert.equal(s.managedCount, 1);
    assert.equal(s.managedBytesBefore, 1_200);
    assert.equal(s.outOfScopeCount, 1);
    assert.equal(s.outOfScopeBytes, 700);
    assert.equal(s.preservedUnrelatedCount, 1);
    assert.equal(s.preservedUnrelatedBytes, 300);
    assert.equal(s.managedCount + s.outOfScopeCount + s.preservedUnrelatedCount, 3);
    assert.equal(
      s.managedBytesBefore + s.outOfScopeBytes + s.preservedUnrelatedBytes,
      s.observedTotalBytes,
    );
    assert.match(formatRetentionLogLine(plan), /out_of_scope_count=1 out_of_scope_bytes=700/);
  }
});

test('API inspector rejects off-origin pagination, repository mismatch, and 403 redaction', async () => {
  const offOrigin = async (url) => {
    if (url.endsWith('/actions/cache/usage')) {
      return response({
        full_name: REPO,
        active_caches_size_in_bytes: 100,
        active_caches_count: 1,
      });
    }
    return response(
      { total_count: 2, actions_caches: [] },
      { link: '<https://evil.example/caches?page=2>; rel="next"' },
    );
  };
  await assert.rejects(
    () =>
      inspectLiveProductionCaches({ repository: REPO, token: FAKE_TOKEN, fetchImpl: offOrigin }),
    /configured origin/,
  );

  const mismatched = async (url) => {
    if (url.endsWith('/actions/cache/usage')) {
      return response({
        full_name: 'fork/orot',
        active_caches_size_in_bytes: 100,
        active_caches_count: 1,
      });
    }
    if (url.includes('/actions/caches?')) return response({ total_count: 5, actions_caches: [] });
    return response({ total_count: 0, workflow_runs: [] });
  };
  const snapshot = await inspectLiveProductionCaches({
    repository: REPO,
    token: FAKE_TOKEN,
    fetchImpl: mismatched,
  });
  assert.equal(snapshot.inventory.complete, false);
  assert.equal(snapshot.inventory.incompleteReason, 'usage_repository_mismatch');

  const forbidden = async () => response({ message: `denied ${FAKE_TOKEN}` }, { status: 403 });
  await assert.rejects(
    () =>
      inspectLiveProductionCaches({ repository: REPO, token: FAKE_TOKEN, fetchImpl: forbidden }),
    (error) => /HTTP 403/.test(error.message) && !error.message.includes(FAKE_TOKEN),
  );
});
