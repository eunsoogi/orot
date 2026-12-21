import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import * as recovery from '../swift-host-recovery.mjs';
import { resolveHostDecision } from '../swift-host-selection.mjs';

const { checkMainHostRecovery, evaluateMainHostRecovery, isSwiftHostJob, isTrustedMainHostRun } =
  recovery;

const CLI_PATH = fileURLToPath(new URL('../select-changed-paths.mjs', import.meta.url));
const REPO = 'eunsoogi/orot';
const shaA = 'a'.repeat(40);
const shaB = 'b'.repeat(40);
const shaC = 'c'.repeat(40);
const docsSelection = { all: false, reason: 'matched-paths', paths: ['docs/guide.md'] };

const makeRun = (overrides = {}) => ({
  id: 100,
  path: '.github/workflows/unit-test.yml',
  event: 'push',
  status: 'completed',
  head_branch: 'main',
  head_sha: shaA,
  created_at: '2026-12-21T01:00:00Z',
  updated_at: '2026-12-21T01:05:00Z',
  repository: { full_name: REPO },
  head_repository: { full_name: REPO, fork: false },
  ...overrides,
});

const makeJob = (overrides = {}) => ({
  id: 200,
  name: 'Swift host regressions',
  status: 'completed',
  conclusion: 'success',
  started_at: '2026-12-21T01:00:10Z',
  completed_at: '2026-12-21T01:03:00Z',
  ...overrides,
});
const obs = (workflowPath, runId, headSha, conclusion, completedAt) => ({
  workflowPath,
  runId,
  jobId: runId * 10,
  headSha,
  conclusion,
  completedAt,
});

test('isSwiftHostJob and isTrustedMainHostRun enforce names, statuses, events, and non-fork provenance', () => {
  for (const name of [
    'Swift host regressions',
    'Test / Swift host regressions',
    'Release / Swift host regressions',
  ])
    assert.equal(isSwiftHostJob(makeJob({ name })), true, name);
  assert.equal(isSwiftHostJob(makeJob({ conclusion: 'skipped' })), false);
  assert.equal(isSwiftHostJob(makeJob({ status: 'in_progress' })), false);
  assert.equal(isSwiftHostJob(makeJob({ name: 'Unit and component tests' })), false);
  const runCases = [
    [{}, true],
    [{ path: '.github/workflows/e2e-test.yml', event: 'schedule' }, true],
    [{ path: '.github/workflows/release.yml', event: 'workflow_dispatch' }, true],
    [{ event: 'pull_request' }, false],
    [{ head_branch: 'feature' }, false],
    [{ head_repository: { full_name: REPO, fork: true } }, false],
    [{ head_repository: { full_name: 'other/orot', fork: false } }, false],
  ];
  for (const [overrides, expected] of runCases)
    assert.equal(isTrustedMainHostRun(makeRun(overrides), REPO), expected);
});

test('failure on any trusted main workflow forces recovery until a newer descendant succeeds', async () => {
  const failureCases = [
    ['.github/workflows/e2e-test.yml', 'Test / Swift host regressions', 'failure'],
    ['.github/workflows/release.yml', 'Release / Swift host regressions', 'timed_out'],
    ['.github/workflows/unit-test.yml', 'Swift host regressions', 'cancelled'],
  ];
  for (const [workflowPath, jobName, conclusion] of failureCases) {
    const failed = obs(workflowPath, 10, shaA, conclusion, '2026-12-21T02:00:00Z');
    const status = evaluateMainHostRecovery([failed]);
    assert.equal(status.healthy, false);
    assert.equal(status.reason, 'missed-failure-recovery');
    assert.equal(status.failedRunId, 10);
    assert.equal(status.failedSha, shaA);
    const decision = await resolveHostDecision(docsSelection, {
      complete: () => true,
      checkRecovery: async () => status,
    });
    assert.equal(decision.run, true, `${workflowPath}/${jobName}`);
    assert.equal(decision.reason, 'missed-failure-recovery');
  }
  const fail = obs('.github/workflows/e2e-test.yml', 10, shaB, 'failure', '2026-12-21T02:00:00Z');
  const oldPass = obs(
    '.github/workflows/unit-test.yml',
    11,
    shaA,
    'success',
    '2026-12-21T03:00:00Z',
  );
  const ancestorMap = (older, newer) =>
    (older === shaA && newer === shaB) || (older === shaB && newer === shaC);
  assert.equal(
    evaluateMainHostRecovery([fail, oldPass], { isAncestor: ancestorMap }).healthy,
    false,
  );
  const descendantPass = { ...oldPass, runId: 12, headSha: shaC };
  const healed = evaluateMainHostRecovery([fail, descendantPass], { isAncestor: ancestorMap });
  assert.equal(healed.healthy, true);
  assert.equal(healed.healedFailure?.runId, 10);
  const skip = await resolveHostDecision(docsSelection, {
    complete: () => true,
    checkRecovery: async () => healed,
  });
  assert.deepEqual({ run: skip.run, reason: skip.reason }, { run: false, reason: 'unchanged' });
});

test('checkMainHostRecovery skips forks and skipped jobs, and fails closed on missing auth or errors', async () => {
  const noAuth = await checkMainHostRecovery({ env: { GITHUB_REPOSITORY: REPO } });
  assert.deepEqual(noAuth, { healthy: false, reason: 'recovery-check-unavailable' });

  const failedApi = await checkMainHostRecovery({
    env: { GITHUB_REPOSITORY: REPO },
    fetchJson: async () => {
      throw new Error('api outage');
    },
  });
  assert.deepEqual(failedApi, { healthy: false, reason: 'recovery-check-unavailable' });

  const responses = {
    'workflows/unit-test.yml/runs': {
      workflow_runs: [
        makeRun({ id: 5, head_sha: shaB, updated_at: '2026-12-21T05:00:00Z' }),
        makeRun({ id: 4, head_sha: shaA, updated_at: '2026-12-21T04:00:00Z' }),
        makeRun({
          id: 9,
          head_sha: shaC,
          updated_at: '2026-12-21T06:00:00Z',
          head_repository: { full_name: REPO, fork: true },
        }),
      ],
    },
    'workflows/e2e-test.yml/runs': {
      workflow_runs: [
        makeRun({
          id: 6,
          path: '.github/workflows/e2e-test.yml',
          event: 'schedule',
          head_sha: shaA,
          updated_at: '2026-12-21T03:00:00Z',
        }),
      ],
    },
    'workflows/release.yml/runs': { workflow_runs: [] },
    'runs/5/jobs': { jobs: [makeJob({ id: 50, conclusion: 'skipped' })] },
    'runs/4/jobs': {
      jobs: [makeJob({ id: 40, conclusion: 'success', completed_at: '2026-12-21T04:02:00Z' })],
    },
    'runs/6/jobs': {
      jobs: [
        makeJob({
          id: 60,
          name: 'Test / Swift host regressions',
          conclusion: 'failure',
          completed_at: '2026-12-21T03:30:00Z',
        }),
      ],
    },
  };
  const fetchJson = async (path) => {
    const key = Object.keys(responses).find((k) => path.includes(k));
    return responses[key] ?? { jobs: [], workflow_runs: [] };
  };
  const result = await checkMainHostRecovery({
    env: { GITHUB_REPOSITORY: REPO },
    fetchJson,
    isAncestor: (older, newer) => older === shaA && newer === shaA,
  });
  assert.equal(result.healthy, true);
  assert.equal(result.latestSuccess?.runId, 4);

  const empty = await checkMainHostRecovery({
    env: { GITHUB_REPOSITORY: REPO },
    fetchJson: async () => ({ workflow_runs: [] }),
  });
  assert.deepEqual(empty, { healthy: false, reason: 'recovery-check-unavailable' });
});

test('CLI fails closed with recovery-check-unavailable when recovery check lacks GITHUB_TOKEN', () => {
  const dir = mkdtempSync(join(tmpdir(), 'orot-host-recovery-cli-'));
  const eventPath = join(dir, 'event.json');
  writeFileSync(
    eventPath,
    JSON.stringify({
      action: 'synchronize',
      pull_request: {
        base: { sha: '2f9f4b12fd59938da824e2cbe33379d822cf3789' },
        head: { sha: '2a09660350d6491bc9ce78b302b2b571396dea47' },
      },
    }),
  );
  try {
    const env = { ...process.env };
    delete env.GITHUB_ACTIONS;
    delete env.GITHUB_OUTPUT;
    delete env.FORCE_SWIFT_HOST;
    env.GITHUB_TOKEN = '';
    env.GITHUB_EVENT_NAME = 'pull_request';
    env.GITHUB_EVENT_PATH = eventPath;
    env.SELECT_SWIFT_HOST = 'true';
    env.SWIFT_HOST_RECOVERY_CHECK = 'true';
    const result = spawnSync(process.execPath, [CLI_PATH], { cwd: dir, encoding: 'utf8', env });
    assert.equal(result.status, 0, result.stderr);
    assert.match(
      result.stdout,
      /Swift host regressions: run=true reason=recovery-check-unavailable/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
