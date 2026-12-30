import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  TRUSTED_HOST_WORKFLOWS,
  evaluateMainHostRecovery,
  isTrustedMainHostRun,
} from '../swift-host-recovery.mjs';
import { resolveHostDecision } from '../swift-host-selection.mjs';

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

const obs = (workflowPath, runId, headSha, conclusion, completedAt) => ({
  workflowPath,
  runId,
  jobId: runId * 10,
  headSha,
  conclusion,
  completedAt,
});

test('isTrustedMainHostRun enforces events, branch and non-fork provenance', () => {
  const runCases = [
    [{}, true],
    [{ event: 'schedule' }, true],
    [{ path: '.github/workflows/e2e-test.yml', event: 'schedule' }, true],
    [{ path: '.github/workflows/release.yml', event: 'workflow_dispatch' }, true],
    [{ event: 'pull_request' }, false],
    [{ head_branch: 'feature' }, false],
    [{ head_repository: { full_name: REPO, fork: true } }, false],
    [{ head_repository: { full_name: 'other/orot', fork: false } }, false],
  ];
  for (const [overrides, expected] of runCases)
    assert.equal(isTrustedMainHostRun(makeRun(overrides), REPO, TRUSTED_HOST_WORKFLOWS), expected);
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
      /Swift host regressions: run=true reason=recovery-check-unavailable \(GITHUB_TOKEN is required\)/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
