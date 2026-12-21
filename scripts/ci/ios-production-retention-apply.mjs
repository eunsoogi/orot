import {
  PRODUCTION_CACHE_PREFIX,
  PRODUCTION_CACHE_REF,
  isManagedProductionCacheKey,
} from './ios-production-retention.mjs';
import { redactSecrets, resolveRepositoryApiContext } from './ios-production-retention-api.mjs';

const REQUEST_TIMEOUT_MS = 15_000;
const isPositiveInt = (value) => Number.isSafeInteger(value) && value > 0;

export function emptyApplyResult(deletionAuthorized, reason) {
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
    reclaimedBytes: 0,
    hadError: false,
  };
}

/**
 * Enforce defense-in-depth guards before deleting any GitHub Actions cache entry.
 * Only superseded, repository-owned main-ref production builds may be targeted.
 */
export function collectSafeDeletionTargets({ expectedRepository, snapshot, plan }) {
  if (plan?.blocked !== false) return { allowed: false, reason: 'plan_blocked', targets: [] };
  if (plan?.retained == null || !isPositiveInt(plan.retained.id)) {
    return { allowed: false, reason: 'missing_retained_entry', targets: [] };
  }
  if (!Array.isArray(plan?.blockingRuns) || plan.blockingRuns.length > 0) {
    return { allowed: false, reason: 'blocking_runs_present', targets: [] };
  }
  if (
    snapshot?.inventory?.complete !== true ||
    (snapshot.inventory.incompleteReason ?? null) !== null
  ) {
    return { allowed: false, reason: 'incomplete_inventory', targets: [] };
  }
  if (
    snapshot?.activeRuns?.complete !== true ||
    (snapshot.activeRuns.incompleteReason ?? null) !== null
  ) {
    return { allowed: false, reason: 'incomplete_active_runs', targets: [] };
  }
  if (!Array.isArray(plan?.evict)) {
    return { allowed: false, reason: 'invalid_evict_list', targets: [] };
  }
  for (const entry of plan.evict) {
    const validTarget =
      entry?.ref === PRODUCTION_CACHE_REF &&
      typeof entry?.key === 'string' &&
      entry.key.startsWith(PRODUCTION_CACHE_PREFIX) &&
      isManagedProductionCacheKey(entry.key) &&
      entry?.owned === true &&
      entry?.repository === expectedRepository &&
      isPositiveInt(entry?.id) &&
      entry.id !== plan.retained.id;
    if (!validTarget) return { allowed: false, reason: 'unsafe_deletion_target', targets: [] };
  }
  return { allowed: true, reason: null, targets: plan.evict };
}

/**
 * Delete only verified superseded production cache entries; 404 is treated as already evicted.
 * Stops immediately on 401/403 or transport errors and redacts tokens from every recorded error.
 */
export async function applyProductionCacheRetention({
  expectedRepository,
  snapshot,
  plan,
  token,
  apiUrl = 'https://api.github.com',
  fetchImpl = fetch,
}) {
  const guard = collectSafeDeletionTargets({ expectedRepository, snapshot, plan });
  if (!guard.allowed) return emptyApplyResult(false, guard.reason);
  if (guard.targets.length === 0) return emptyApplyResult(true, 'nothing_to_delete');

  const { apiBase, expectedOrigin, repoPath } = resolveRepositoryApiContext(
    expectedRepository,
    token,
    apiUrl,
  );
  const deleted = [];
  const alreadyEvicted = [];
  const failed = [];
  let reclaimedBytes = 0;

  for (const target of guard.targets) {
    const url = `${apiBase}${repoPath}/actions/caches/${encodeURIComponent(String(target.id))}`;
    if (new URL(url).origin !== expectedOrigin) {
      failed.push({
        id: target.id,
        key: target.key,
        sizeInBytes: target.sizeInBytes,
        status: null,
        error: 'GitHub API DELETE request left its configured origin.',
      });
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
        if (response.status === 401 || response.status === 403) break;
      }
    } catch (error) {
      failed.push({
        id: target.id,
        key: target.key,
        sizeInBytes: target.sizeInBytes,
        status: null,
        error: redactSecrets(error?.message ?? String(error), [token]),
      });
      break;
    }
  }

  let reason = 'already_evicted';
  if (failed.some((item) => item.status === 401 || item.status === 403)) {
    reason = 'apply_permission_denied';
  } else if (failed.length > 0) {
    reason = 'apply_partial_failure';
  } else if (deleted.length > 0 && alreadyEvicted.length > 0) {
    reason = 'applied_with_already_evicted';
  } else if (deleted.length > 0) {
    reason = 'applied';
  }
  return {
    mode: 'apply',
    deletionAuthorized: true,
    applied: deleted.length > 0,
    reason,
    deleted,
    alreadyEvicted,
    failed,
    deletedIds: deleted.map((item) => item.id),
    alreadyEvictedIds: alreadyEvicted.map((item) => item.id),
    failedIds: failed.map((item) => item.id),
    reclaimedBytes,
    hadError: failed.length > 0,
  };
}
