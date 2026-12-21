import {
  PRODUCTION_CACHE_PREFIX,
  PRODUCTION_CACHE_REF,
  classifyActiveRuns,
  isManagedProductionCacheKey,
} from './ios-production-retention.mjs';
import { redactSecrets } from './ios-production-retention-api.mjs';

const isPositiveInt = (value) => Number.isSafeInteger(value) && value > 0;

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

/** Re-verify active workflow runs immediately before issuing a DELETE request (TOCTOU guard). */
export async function recheckActiveRunsBeforeDelete({
  checkRuns,
  expectedRepository,
  currentRunId,
  nonConsumerWorkflowPaths,
  token,
}) {
  let latestRuns;
  try {
    latestRuns = await checkRuns();
  } catch (error) {
    return {
      ok: false,
      reason: 'active_runs_recheck_failed',
      hadError: true,
      blockingRuns: [],
      error: redactSecrets(error?.message ?? String(error), [token]),
    };
  }
  if (
    latestRuns?.complete !== true ||
    (latestRuns.incompleteReason ?? null) !== null ||
    !Array.isArray(latestRuns.runs)
  ) {
    const detail = latestRuns?.incompleteReason ?? 'active_runs_recheck_incomplete';
    return {
      ok: false,
      reason: 'active_runs_recheck_incomplete',
      hadError: true,
      blockingRuns: [],
      error: redactSecrets(String(detail), [token]),
    };
  }
  const runMeta = classifyActiveRuns(
    latestRuns,
    expectedRepository,
    currentRunId,
    nonConsumerWorkflowPaths,
  );
  if (runMeta.errorReason) {
    return {
      ok: false,
      reason: runMeta.errorReason,
      hadError: true,
      blockingRuns: runMeta.blockingRuns,
      error: runMeta.errorReason,
    };
  }
  if (runMeta.blockingRuns.length > 0) {
    return {
      ok: false,
      reason: 'active_runs_started_before_delete',
      hadError: false,
      blockingRuns: runMeta.blockingRuns,
      error: null,
    };
  }
  return { ok: true, reason: null, hadError: false, blockingRuns: [], error: null };
}
