import { spawnSync } from 'node:child_process';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const FULL_SHA = /^[a-f0-9]{40}$/i;
const HOST_JOB_NAME = /^(?:(?:Test|Release) \/ )?Swift host regressions$/;

// Only trusted main runs from workflows that execute the shipping Swift host suite
// may prove recovery or trigger automatic missed-failure restoration.
export const TRUSTED_HOST_WORKFLOWS = Object.freeze({
  '.github/workflows/unit-test.yml': Object.freeze(['push', 'workflow_dispatch']),
  '.github/workflows/e2e-test.yml': Object.freeze(['schedule', 'workflow_dispatch']),
  '.github/workflows/release.yml': Object.freeze(['workflow_dispatch']),
});

/** Match completed, non-skipped Swift host regression jobs across Unit Test, E2E Test, and Release. */
export function isSwiftHostJob(job) {
  return (
    job?.status === 'completed' &&
    job.conclusion !== 'skipped' &&
    HOST_JOB_NAME.test(job.name ?? '')
  );
}

/** Reject forks, non-main branches, untrusted events, and incomplete run metadata. */
export function isTrustedMainHostRun(run, repository, workflows = TRUSTED_HOST_WORKFLOWS) {
  const allowedEvents = workflows[run?.path];
  return Boolean(
    Array.isArray(allowedEvents) &&
    allowedEvents.includes(run.event) &&
    run.status === 'completed' &&
    run.head_branch === 'main' &&
    run.repository?.full_name === repository &&
    run.head_repository?.full_name === repository &&
    run.head_repository?.fork !== true &&
    FULL_SHA.test(run.head_sha ?? '') &&
    Number.isSafeInteger(run.id) &&
    run.id > 0,
  );
}

function eventTime(item) {
  return Date.parse(item.completedAt ?? item.createdAt ?? '') || 0;
}

function compareNewestFirst(left, right) {
  return (
    eventTime(right) - eventTime(left) ||
    Number(right.runId ?? 0) - Number(left.runId ?? 0) ||
    Number(right.jobId ?? 0) - Number(left.jobId ?? 0)
  );
}

/** Keep skipping disabled after any trusted main host failure until a newer trusted main
 * success on that commit or a descendant commit proves the regression is healed.
 */
export function evaluateMainHostRecovery(observations, { isAncestor } = {}) {
  if (!Array.isArray(observations) || observations.length === 0) {
    return { healthy: false, reason: 'recovery-check-unavailable' };
  }
  const sorted = [...observations].sort(compareNewestFirst);
  const latestFailure = sorted.find((entry) => entry.conclusion !== 'success');
  if (!latestFailure) {
    return { healthy: true, reason: 'healthy', latestSuccess: sorted[0] };
  }
  const latestSuccess = sorted.find((entry) => entry.conclusion === 'success');
  const newer =
    latestSuccess &&
    (eventTime(latestSuccess) > eventTime(latestFailure) ||
      (eventTime(latestSuccess) === eventTime(latestFailure) &&
        Number(latestSuccess.runId ?? 0) > Number(latestFailure.runId ?? 0)));
  if (
    newer &&
    typeof isAncestor === 'function' &&
    isAncestor(latestFailure.headSha.toLowerCase(), latestSuccess.headSha.toLowerCase()) === true
  ) {
    return { healthy: true, reason: 'healthy', latestSuccess, healedFailure: latestFailure };
  }
  return {
    healthy: false,
    reason: 'missed-failure-recovery',
    failedRunId: latestFailure.runId,
    failedJobId: latestFailure.jobId,
    failedSha: latestFailure.headSha.toLowerCase(),
    failedWorkflow: latestFailure.workflowPath,
    failedConclusion: latestFailure.conclusion,
  };
}

export function gitIsAncestor(olderSha, newerSha, root = ROOT) {
  if (!FULL_SHA.test(olderSha ?? '') || !FULL_SHA.test(newerSha ?? '')) return false;
  const result = spawnSync('git', ['-C', root, 'merge-base', '--is-ancestor', olderSha, newerSha], {
    stdio: 'ignore',
  });
  return !result.error && result.status === 0;
}

export function createGithubFetcher(token) {
  return async (path) => {
    const response = await fetch(`https://api.github.com/${path}`, {
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28',
      },
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) {
      throw new Error(`GitHub API ${response.status} for ${path}`);
    }
    return response.json();
  };
}

/** Query trusted main workflow runs for Swift host outcomes and fail closed on missing auth or API errors. */
export async function checkMainHostRecovery({
  env = process.env,
  fetchJson,
  isAncestor,
  root = ROOT,
} = {}) {
  const repository = env.GITHUB_REPOSITORY || 'eunsoogi/orot';
  const token = env.GITHUB_TOKEN || '';
  if (!fetchJson && !token) {
    return { healthy: false, reason: 'recovery-check-unavailable' };
  }
  const readJson = fetchJson ?? createGithubFetcher(token);
  const observations = [];
  try {
    for (const workflowPath of Object.keys(TRUSTED_HOST_WORKFLOWS)) {
      const file = basename(workflowPath);
      const runsPayload = await readJson(
        `repos/${repository}/actions/workflows/${file}/runs?branch=main&status=completed&per_page=10`,
      );
      const trustedRuns = (runsPayload?.workflow_runs ?? [])
        .filter((run) => run.path === workflowPath && isTrustedMainHostRun(run, repository))
        .sort(
          (a, b) =>
            (Date.parse(b.updated_at ?? b.created_at ?? '') || 0) -
              (Date.parse(a.updated_at ?? a.created_at ?? '') || 0) ||
            Number(b.id ?? 0) - Number(a.id ?? 0),
        );
      for (const run of trustedRuns.slice(0, 5)) {
        const jobsPayload = await readJson(
          `repos/${repository}/actions/runs/${run.id}/jobs?per_page=100`,
        );
        const hostJobs = (jobsPayload?.jobs ?? []).filter(isSwiftHostJob);
        if (!hostJobs.length) continue;
        for (const job of hostJobs) {
          observations.push({
            workflowPath: run.path,
            runId: run.id,
            jobId: job.id,
            headSha: run.head_sha.toLowerCase(),
            conclusion: job.conclusion,
            completedAt: job.completed_at ?? run.updated_at,
            createdAt: job.started_at ?? run.created_at,
          });
        }
        break;
      }
    }
    return evaluateMainHostRecovery(observations, {
      isAncestor: isAncestor ?? ((older, newer) => gitIsAncestor(older, newer, root)),
    });
  } catch {
    return { healthy: false, reason: 'recovery-check-unavailable' };
  }
}
