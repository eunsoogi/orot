import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import test from 'node:test';
import {
  PRODUCTION_CACHE_REF,
  planProductionCacheRetention,
} from '../ios-production-retention.mjs';
import { formatRetentionLogLine } from '../ios-production-retention-api.mjs';
import {
  applyProductionCacheRetention,
  collectSafeDeletionTargets,
} from '../ios-production-retention-apply.mjs';

const REPO = 'eunsoogi/orot';
const FAKE_TOKEN = 'ghu_syntheticApplyToken987654321';
const CLI_PATH = resolve('scripts/ci/ios-production-retention-cli.mjs');
const key = (d) =>
  `orot-ios-production-v1-macOS-ARM64-macos-27.0.1-xcode-${'a'.repeat(64)}-platform-${'b'.repeat(64)}-source-${d.repeat(64)}`;
const entry = (id, digit, createdAt, sizeInBytes, extra = {}) => ({
  id,
  key: key(digit),
  ref: PRODUCTION_CACHE_REF,
  createdAt,
  sizeInBytes,
  repository: REPO,
  owned: true,
  active: false,
  usable: true,
  upload: 'success',
  ...extra,
});
const oldA = entry(10, '1', '2026-12-18T00:00:00Z', 1_000);
const oldB = entry(11, '2', '2026-12-19T00:00:00Z', 1_100);
const newest = entry(12, '3', '2026-12-20T00:00:00Z', 1_200);
const snapOf = (entries = [oldA, oldB, newest], runs = [], inv = {}, ar = {}) => ({
  inventory: { complete: true, repository: REPO, entries, incompleteReason: null, ...inv },
  activeRuns: { complete: true, runs, incompleteReason: null, ...ar },
});
const planOf = (snapshot) =>
  planProductionCacheRetention({ expectedRepository: REPO, ...snapshot });
const apply = (snapshot, plan, fetchImpl) =>
  applyProductionCacheRetention({
    expectedRepository: REPO,
    snapshot,
    plan,
    token: FAKE_TOKEN,
    fetchImpl,
  });
const isSafe = (snapshot, plan) =>
  collectSafeDeletionTargets({ expectedRepository: REPO, snapshot, plan }).allowed;
const okResp = (status = 204) => ({ ok: status >= 200 && status < 300, status });
const toApiRow = ({ id, key: k, ref, createdAt: created_at, sizeInBytes: size_in_bytes }) => ({
  id,
  key: k,
  ref,
  created_at,
  size_in_bytes,
});

async function withMockServer(deleteStatus, fn) {
  const deleted = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (req.method === 'DELETE' && url.pathname.startsWith(`/repos/${REPO}/actions/caches/`)) {
      const id = Number(url.pathname.split('/').pop());
      deleted.push(id);
      res.writeHead(typeof deleteStatus === 'function' ? deleteStatus(id) : deleteStatus);
      return res.end();
    }
    res.setHeader('content-type', 'application/json');
    if (url.pathname.endsWith('/actions/cache/usage')) {
      return res.end(
        JSON.stringify({
          full_name: REPO,
          active_caches_size_in_bytes: 3300,
          active_caches_count: 3,
        }),
      );
    }
    if (url.pathname.endsWith('/actions/caches')) {
      return res.end(
        JSON.stringify({ total_count: 3, actions_caches: [oldA, oldB, newest].map(toApiRow) }),
      );
    }
    return res.end(JSON.stringify({ total_count: 0, workflow_runs: [] }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    await fn(`http://127.0.0.1:${server.address().port}`, deleted);
  } finally {
    server.close();
  }
}

function runCli(args, env) {
  return new Promise((resolveRun, reject) => {
    const clean = { GITHUB_ACTIONS: 'false', GITHUB_EVENT_NAME: '', GITHUB_REF: '', ...env };
    const child = spawn(process.execPath, [CLI_PATH, ...args], {
      env: { ...process.env, OROT_PRODUCTION_REPOSITORY_FORK: '', ...clean },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (c) => (stdout += c));
    child.stderr.on('data', (c) => (stderr += c));
    child.on('error', reject);
    child.on('close', (status) => resolveRun({ status, stdout, stderr }));
  });
}

test('apply deletes only superseded main caches and preserves the retained entry', async () => {
  const snapshot = snapOf();
  const plan = planOf(snapshot);
  const calls = [];
  const res = await apply(snapshot, plan, async (u, i) => (calls.push([i.method, u]), okResp()));
  assert.deepEqual(calls, [
    ['DELETE', `https://api.github.com/repos/${REPO}/actions/caches/11`],
    ['DELETE', `https://api.github.com/repos/${REPO}/actions/caches/10`],
  ]);
  assert.deepEqual(
    [res.deletedIds, res.reclaimedBytes, res.reason, res.hadError],
    [[11, 10], 2_100, 'applied', false],
  );
  const log = formatRetentionLogLine(plan, res);
  assert.match(log, /mode=apply deletion_authorized=true .*deleted_count=2 .*reclaimed_bytes=2100/);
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
  const cleanSnap = snapOf();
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

test('apply handles 404 safely, stops on 403, and redacts credentials', async () => {
  const snapshot = snapOf();
  const plan = planOf(snapshot);
  const partial = await apply(snapshot, plan, async (url) =>
    okResp(url.endsWith('/11') ? 404 : 204),
  );
  assert.deepEqual([partial.alreadyEvictedIds, partial.deletedIds], [[11], [10]]);
  assert.equal(partial.reason, 'applied_with_already_evicted');
  assert.equal(partial.hadError, false);
  let attempts = 0;
  const denied = await apply(snapshot, plan, async () => ((attempts += 1), okResp(403)));
  assert.deepEqual(
    [attempts, denied.reason, denied.hadError],
    [1, 'apply_permission_denied', true],
  );
  assert.ok(!JSON.stringify(denied).includes(FAKE_TOKEN));
});

test('CLI gates --apply on non-fork main events and keeps diagnostic mode non-fatal', async () => {
  await withMockServer(
    (id) => (id === 11 ? 404 : 204),
    async (apiUrl, deleted) => {
      const base = { GITHUB_TOKEN: FAKE_TOKEN, GITHUB_REPOSITORY: REPO, GITHUB_API_URL: apiUrl };
      assert.equal((await runCli([], base)).status, 0);
      assert.deepEqual(deleted, []);
      const blockedEnvs = [
        {
          GITHUB_ACTIONS: 'true',
          GITHUB_EVENT_NAME: 'pull_request',
          GITHUB_REF: 'refs/heads/main',
        },
        {
          GITHUB_ACTIONS: 'true',
          GITHUB_EVENT_NAME: 'schedule',
          GITHUB_REF: 'refs/heads/work/ci-4275',
        },
        {
          GITHUB_ACTIONS: 'true',
          GITHUB_EVENT_NAME: 'schedule',
          GITHUB_REF: 'refs/heads/main',
          OROT_PRODUCTION_REPOSITORY_FORK: 'true',
        },
      ];
      for (const override of blockedEnvs) {
        const gated = await runCli(['--apply'], { ...base, ...override });
        assert.equal(gated.status, 0);
        assert.match(gated.stdout, /apply_reason=apply_disallowed_for_event_or_ref/);
        assert.deepEqual(deleted, []);
      }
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
  await withMockServer(403, async (apiUrl) => {
    const diag = await runCli(['--apply', '--diagnostic-only'], {
      GITHUB_TOKEN: FAKE_TOKEN,
      GITHUB_REPOSITORY: REPO,
      GITHUB_API_URL: apiUrl,
    });
    assert.equal(diag.status, 0);
    assert.match(diag.stdout, /apply_reason=apply_permission_denied/);
    assert.ok(!diag.stdout.includes(FAKE_TOKEN));
  });
});
