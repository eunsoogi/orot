import {
  inspectActiveWorkflowRuns,
  redactSecrets,
  resolveRepositoryApiContext,
} from './ios-production-retention-api.mjs';
import {
  collectSafeDeletionTargets,
  recheckActiveRunsBeforeDelete,
} from './ios-production-retention-guards.mjs';

export { collectSafeDeletionTargets } from './ios-production-retention-guards.mjs';

const REQUEST_TIMEOUT_MS = 15_000;

export function emptyApplyResult(deletionAuthorized, reason, extra = {}) {
  return {
    mode: 'apply',
    deletionAuthorized,
    applied: false,
    reason,
    deleted: [],
    alreadyEvicted: [],
    failed: [],
    deletedIds: [],
    alreadyEvictedIds: [],
    failedIds: [],
    remainingIds: [],
    partialDelete: false,
    recheckBlockingRuns: [],
    reclaimedBytes: 0,
    hadError: false,
    ...extra,
  };
}

function resolveApplyReason({ recheckAbortReason, failed, deleted, alreadyEvicted }) {
  if (recheckAbortReason) return recheckAbortReason;
  if (failed.some((item) => item.status === 401 || item.status === 403)) {
    return 'apply_permission_denied';
  }
  if (failed.length > 0 && deleted.length > 0) return 'apply_partial_failure';
  if (failed.some((item) => item.status >= 500)) return 'apply_server_error';
  if (failed.length > 0 && failed.every((item) => item.status === null)) {
    return 'apply_transport_error';
  }
  if (failed.length > 0) return 'apply_partial_failure';
  if (deleted.length > 0 && alreadyEvicted.length > 0) return 'applied_with_already_evicted';
  return deleted.length > 0 ? 'applied' : 'already_evicted';
}

/**
 * Delete only verified superseded production cache entries; 404 is treated as already evicted.
 * Rechecks active runs before each DELETE and stops fail-closed on any non-404 error.
 */
export async function applyProductionCacheRetention({
  expectedRepository,
  snapshot,
  plan,
  token,
  apiUrl = 'https://api.github.com',
  fetchImpl = fetch,
  currentRunId,
  nonConsumerWorkflowPaths,
  recheckActiveRuns,
}) {
  const guard = collectSafeDeletionTargets({ expectedRepository, snapshot, plan });
  if (!guard.allowed) return emptyApplyResult(false, guard.reason);
  if (guard.targets.length === 0) return emptyApplyResult(true, 'nothing_to_delete');

  const { apiBase, expectedOrigin, repoPath } = resolveRepositoryApiContext(
    expectedRepository,
    token,
    apiUrl,
  );
  const checkRuns =
    recheckActiveRuns ??
    (() => inspectActiveWorkflowRuns({ repository: expectedRepository, token, apiUrl, fetchImpl }));
  const deleted = [];
  const alreadyEvicted = [];
  const failed = [];
  let remainingIds = [];
  let recheckAbortReason = null;
  let recheckBlockingRuns = [];
  let recheckHadError = false;
  let recheckError = null;
  let reclaimedBytes = 0;

  for (let i = 0; i < guard.targets.length; i += 1) {
    const target = guard.targets[i];
    const recheck = await recheckActiveRunsBeforeDelete({
      checkRuns,
      expectedRepository,
      currentRunId,
      nonConsumerWorkflowPaths,
      token,
    });
    if (!recheck.ok) {
      remainingIds = guard.targets.slice(i).map((item) => item.id);
      recheckAbortReason = recheck.reason;
      recheckBlockingRuns = recheck.blockingRuns;
      recheckHadError = recheck.hadError;
      recheckError = recheck.error;
      break;
    }
    const url = `${apiBase}${repoPath}/actions/caches/${encodeURIComponent(String(target.id))}`;
    if (new URL(url).origin !== expectedOrigin) {
      failed.push({
        id: target.id,
        key: target.key,
        sizeInBytes: target.sizeInBytes,
        status: null,
        error: 'GitHub API DELETE request left its configured origin.',
      });
      remainingIds = guard.targets.slice(i + 1).map((item) => item.id);
      break;
    }
    try {
      const response = await fetchImpl(url, {
        method: 'DELETE',
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${token}`,
          'X-GitHub-Api-Version': '2022-11-28',
        },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (response.ok) {
        deleted.push({
          id: target.id,
          key: target.key,
          sizeInBytes: target.sizeInBytes,
          status: response.status,
        });
        reclaimedBytes += Number.isSafeInteger(target.sizeInBytes) ? target.sizeInBytes : 0;
      } else if (response.status === 404) {
        alreadyEvicted.push({
          id: target.id,
          key: target.key,
          sizeInBytes: target.sizeInBytes,
          status: 404,
          note: 'already_evicted',
        });
      } else {
        failed.push({
          id: target.id,
          key: target.key,
          sizeInBytes: target.sizeInBytes,
          status: response.status,
          error: redactSecrets(`GitHub API DELETE returned HTTP ${response.status}`, [token]),
        });
        remainingIds = guard.targets.slice(i + 1).map((item) => item.id);
        break;
      }
    } catch (error) {
      failed.push({
        id: target.id,
        key: target.key,
        sizeInBytes: target.sizeInBytes,
        status: null,
        error: redactSecrets(error?.message ?? String(error), [token]),
      });
      remainingIds = guard.targets.slice(i + 1).map((item) => item.id);
      break;
    }
  }

  return {
    mode: 'apply',
    deletionAuthorized: true,
    applied: deleted.length > 0,
    reason: resolveApplyReason({ recheckAbortReason, failed, deleted, alreadyEvicted }),
    deleted,
    alreadyEvicted,
    failed,
    deletedIds: deleted.map((item) => item.id),
    alreadyEvictedIds: alreadyEvicted.map((item) => item.id),
    failedIds: failed.map((item) => item.id),
    remainingIds,
    partialDelete: deleted.length > 0 && (failed.length > 0 || remainingIds.length > 0),
    recheckBlockingRuns,
    ...(recheckError ? { recheckError } : {}),
    reclaimedBytes,
    hadError: failed.length > 0 || recheckHadError,
  };
}
