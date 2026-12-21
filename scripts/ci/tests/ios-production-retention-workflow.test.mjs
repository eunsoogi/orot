import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import {
  PRODUCTION_CACHE_CONSUMER_WORKFLOWS,
  VERIFIED_NON_CONSUMER_WORKFLOWS,
} from '../ios-production-retention.mjs';
import {
  formatRetentionLogLine,
  inspectLiveProductionCaches,
  redactSecrets,
} from '../ios-production-retention-api.mjs';
import { expandedActionSteps, workflow } from './fixtures/ios-workflow.mjs';

const REPO = 'eunsoogi/orot';
const FAKE_TOKEN = 'ghu_syntheticTokenValue1234567890';
const CLI_PATH = resolve('scripts/ci/ios-production-retention-cli.mjs');

function makeKey(digit) {
  return `orot-ios-production-v1-macOS-ARM64-macos-27.0.1-xcode-${'a'.repeat(64)}-platform-${'b'.repeat(64)}-source-${digit.repeat(64)}`;
}

function response(body, { status = 200, link = null } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => (name.toLowerCase() === 'link' ? link : null) },
    json: async () => body,
  };
}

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
  assert.ok(calls.length > 0);
  assert.ok(calls.every((call) => call.method === 'GET'));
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
      storage: { managedCount: 2 },
    }).includes(FAKE_TOKEN),
  );
});

test('API inspector rejects off-origin pagination, repository mismatch, and count drift', async () => {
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
    if (url.includes('/actions/caches?')) {
      return response({ total_count: 5, actions_caches: [] });
    }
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

test('CLI defaults safely to dry-run and rejects arbitrary delete flags', () => {
  const deniedDelete = spawnSync(process.execPath, [CLI_PATH, '--delete'], {
    encoding: 'utf8',
    env: { ...process.env, GITHUB_TOKEN: FAKE_TOKEN, GITHUB_REPOSITORY: REPO },
  });
  assert.equal(deniedDelete.status, 1);
  assert.match(deniedDelete.stderr, /safe default --dry-run/);
  assert.ok(!deniedDelete.stderr.includes(FAKE_TOKEN));

  const conflict = spawnSync(process.execPath, [CLI_PATH, '--dry-run', '--apply'], {
    encoding: 'utf8',
    env: { ...process.env, GITHUB_TOKEN: FAKE_TOKEN, GITHUB_REPOSITORY: REPO },
  });
  assert.equal(conflict.status, 1);
  assert.match(conflict.stderr, /Cannot combine/);

  const diag = spawnSync(process.execPath, [CLI_PATH, '--diagnostic-only'], {
    encoding: 'utf8',
    env: { ...process.env, GITHUB_TOKEN: '', GITHUB_REPOSITORY: REPO },
  });
  assert.equal(diag.status, 0);
  assert.match(diag.stdout, /mode=dry-run/);
  assert.match(diag.stdout, /status=unavailable/);
  assert.match(diag.stdout, /evict_count=0/);
});

test('static consumer audit matches every workflow and composite action in the repository', () => {
  const workflows = readdirSync('.github/workflows')
    .filter((name) => name.endsWith('.yml'))
    .map((name) => `.github/workflows/${name}`)
    .sort();
  const actions = readdirSync('.github/actions')
    .map((name) => `.github/actions/${name}/action.yml`)
    .sort();

  const workflowConsumers = workflows.filter((path) =>
    /orot-ios-production-v1|ios-production-validation/.test(readFileSync(path, 'utf8')),
  );
  const actionConsumers = actions.filter((path) =>
    /orot-ios-production-v1|ios-production-validation/.test(readFileSync(path, 'utf8')),
  );
  assert.deepEqual(workflowConsumers, [...PRODUCTION_CACHE_CONSUMER_WORKFLOWS].sort());
  assert.deepEqual(actionConsumers, ['.github/actions/ios-production-validation/action.yml']);

  const expectedNonConsumers = workflows.filter(
    (path) => !PRODUCTION_CACHE_CONSUMER_WORKFLOWS.includes(path),
  );
  assert.deepEqual([...VERIFIED_NON_CONSUMER_WORKFLOWS].sort(), expectedNonConsumers);
  for (const consumer of PRODUCTION_CACHE_CONSUMER_WORKFLOWS) {
    assert.ok(!VERIFIED_NON_CONSUMER_WORKFLOWS.includes(consumer));
  }
});

test('workflows grant minimal actions: write to production validation and gate apply to main', () => {
  const prod = workflow('.github/workflows/ios-production-validation.yml');
  const e2e = workflow('.github/workflows/e2e-test.yml');
  assert.deepEqual(prod.permissions, { contents: 'read' });
  assert.deepEqual(prod.jobs.defaults.permissions, { contents: 'read' });
  assert.deepEqual(prod.jobs.validation.permissions, { actions: 'write', contents: 'read' });
  assert.deepEqual(e2e.permissions, { contents: 'read' });
  assert.deepEqual(e2e.jobs.production_validation.permissions, {
    actions: 'write',
    contents: 'read',
  });
  for (const [jobId, job] of Object.entries(e2e.jobs)) {
    if (jobId === 'production_validation') continue;
    assert.notEqual(job.permissions?.actions, 'write', `${jobId} must not request actions: write`);
  }

  const steps = expandedActionSteps('.github/actions/ios-production-validation/action.yml');
  const indexOf = (needle) => steps.findIndex((step) => step.run?.includes(needle));
  const buildIndex = indexOf('build-ios-simulator-app.sh build');
  const boundaryIndex = indexOf('verify-apple-model-product.mjs production');
  const receiptIndex = indexOf('ios-production-receipt.mjs write');
  const saveIndex = steps.findIndex((step) => step.id === 'production_cache_save');
  const retentionIndex = indexOf('ios-production-retention-cli.mjs "$mode" --diagnostic-only');

  assert.equal(steps[buildIndex].if, "steps.production_cache.outputs.app_reusable != 'true'");
  assert.equal(steps[boundaryIndex].if, undefined);
  assert.equal(steps[receiptIndex].if, undefined);
  assert.ok(saveIndex > receiptIndex && retentionIndex > saveIndex);
  assert.equal(steps[retentionIndex].if, 'always()');
  assert.match(steps[retentionIndex].run, /mode="--dry-run"/);
  assert.match(steps[retentionIndex].run, /GITHUB_REF:-.*refs\/heads\/main/);
  assert.match(steps[retentionIndex].run, /GITHUB_EVENT_NAME:-.*pull_request/);
  assert.match(steps[retentionIndex].run, /pull_request_target/);
  assert.match(steps[retentionIndex].run, /OROT_PRODUCTION_REPOSITORY_FORK:-.*!= "true"/);
  assert.match(steps[retentionIndex].run, /OROT_PRODUCTION_RECEIPT_OUTCOME:-.*== "success"/);
  assert.match(steps[retentionIndex].run, /OROT_PRODUCTION_CACHE_SAVE_OUTCOME:-.*== "success"/);
  assert.match(steps[retentionIndex].run, /run-command\.sh production-cache-retention/);
});
