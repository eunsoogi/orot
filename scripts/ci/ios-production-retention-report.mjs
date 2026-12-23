// Pure storage summary, plan builder, and log/summary formatters for production cache retention.

const isNonNegInt = (v) => Number.isSafeInteger(v) && v >= 0;
const sumBytes = (list) =>
  list.reduce((s, e) => s + (isNonNegInt(e?.sizeInBytes) ? e.sizeInBytes : 0), 0);

/**
 * Summarize storage counts and bytes while keeping main-ref managed, non-main out-of-scope,
 * and unrelated caches disjoint so their sums match observed totals in full and partial scans.
 */
export function summarizeRetentionStorage(inv, managed, outOfScope, unrelated, evict) {
  const managedBytesBefore = sumBytes(managed);
  const outOfScopeBytes = sumBytes(outOfScope);
  const reclaimableBytes = sumBytes(evict);
  const entries = Array.isArray(inv?.entries) ? inv.entries : null;
  const totalCount = isNonNegInt(inv?.observedTotalCount)
    ? inv.observedTotalCount
    : (entries?.length ?? null);
  const totalBytes = isNonNegInt(inv?.observedTotalBytes)
    ? inv.observedTotalBytes
    : entries
      ? sumBytes(entries)
      : null;
  const retainedBytes = Math.max(0, managedBytesBefore - reclaimableBytes);
  return {
    observedTotalBytes: totalBytes,
    observedTotalCount: totalCount,
    managedCount: managed.length,
    managedBytesBefore,
    outOfScopeCount: outOfScope.length,
    outOfScopeBytes,
    retainedBytes,
    reclaimableBytes,
    projectedManagedBytesAfter: retainedBytes,
    projectedTotalBytesAfter:
      totalBytes === null ? null : Math.max(0, totalBytes - reclaimableBytes),
    preservedUnrelatedCount: isNonNegInt(inv?.preservedUnrelatedCount)
      ? inv.preservedUnrelatedCount
      : unrelated.length,
    preservedUnrelatedBytes: isNonNegInt(inv?.preservedUnrelatedBytes)
      ? inv.preservedUnrelatedBytes
      : sumBytes(unrelated),
  };
}

export function makeRetentionPlan(blocked, reason, ctx, retained = null, evict = []) {
  const storage = summarizeRetentionStorage(
    ctx.inventory,
    ctx.managed,
    ctx.outOfScope,
    ctx.unrelated,
    evict,
  );
  return {
    mode: 'dry-run',
    deletionAuthorized: false,
    blocked,
    reason,
    retained,
    evict,
    evictIds: evict.map((entry) => entry.id),
    outOfScopeCount: ctx.outOfScope.length,
    outOfScopeBytes: storage.outOfScopeBytes,
    blockingRuns: ctx.blockingRuns,
    nonConsumerActiveRuns: ctx.nonConsumerActiveRuns,
    selfRuns: ctx.selfRuns,
    storage,
  };
}

export function formatRetentionLogLine(plan, applyResult = null, { consistencyRetries = 0 } = {}) {
  const s = plan?.storage ?? {};
  const parts = [
    'IOS_PRODUCTION_CACHE_RETENTION',
    `mode=${applyResult ? 'apply' : (plan?.mode ?? 'dry-run')}`,
    `deletion_authorized=${Boolean(applyResult ? applyResult.deletionAuthorized : plan?.deletionAuthorized)}`,
    `blocked=${Boolean(plan?.blocked)}`,
    `reason=${plan?.reason ?? 'unknown'}`,
    `managed_count=${s.managedCount ?? 0}`,
    `evict_count=${plan?.evictIds?.length ?? 0}`,
    `retained_id=${plan?.retained?.id ?? 'none'}`,
    `retained_key=${plan?.retained?.key ?? 'none'}`,
    `observed_total_bytes=${s.observedTotalBytes ?? 'unknown'}`,
    `managed_bytes_before=${s.managedBytesBefore ?? 0}`,
    `out_of_scope_count=${s.outOfScopeCount ?? 0}`,
    `out_of_scope_bytes=${s.outOfScopeBytes ?? 0}`,
    `reclaimable_bytes=${s.reclaimableBytes ?? 0}`,
    `projected_total_bytes_after=${s.projectedTotalBytesAfter ?? 'unknown'}`,
    `blocking_runs=${plan?.blockingRuns?.length ?? 0}`,
    `consistency_retries=${consistencyRetries}`,
  ];
  if (applyResult) {
    parts.push(
      `deleted_count=${applyResult.deletedIds.length}`,
      `already_evicted_count=${applyResult.alreadyEvictedIds.length}`,
      `failed_count=${applyResult.failedIds.length}`,
      `remaining_count=${applyResult.remainingIds?.length ?? 0}`,
      `partial_delete=${Boolean(applyResult.partialDelete)}`,
      `reclaimed_bytes=${applyResult.reclaimedBytes}`,
      `apply_reason=${applyResult.reason}`,
    );
  }
  return parts.join(' ');
}

export function buildCompactSummary(
  plan,
  context,
  snapshot,
  applyResult,
  { consistencyRetries = 0 } = {},
) {
  return {
    mode: applyResult ? 'apply' : plan.mode,
    deletionAuthorized: applyResult ? applyResult.deletionAuthorized : plan.deletionAuthorized,
    blocked: plan.blocked,
    reason: plan.reason,
    retainedId: plan.retained?.id ?? null,
    retainedKey: plan.retained?.key ?? null,
    evictIds: plan.evictIds,
    outOfScopeCount: plan.outOfScopeCount,
    outOfScopeBytes: plan.storage.outOfScopeBytes,
    consistencyRetries,
    storage: plan.storage,
    blockingRuns: plan.blockingRuns,
    nonConsumerActiveRunCount: plan.nonConsumerActiveRuns.length,
    selfRunCount: plan.selfRuns.length,
    workflowContext: {
      cacheHit: context.saveOutcome === 'hit',
      saveOutcome: context.saveOutcome ?? null,
      receiptOutcome: context.receiptOutcome ?? null,
      appReusable: context.appReusable ?? null,
    },
    inventoryIncompleteReason: snapshot.inventory.incompleteReason ?? null,
    activeRunsIncompleteReason: snapshot.activeRuns.incompleteReason ?? null,
    ...(applyResult
      ? {
          apply: {
            applied: applyResult.applied,
            reason: applyResult.reason,
            deletedIds: applyResult.deletedIds,
            alreadyEvictedIds: applyResult.alreadyEvictedIds,
            failedIds: applyResult.failedIds,
            remainingIds: applyResult.remainingIds ?? [],
            partialDelete: Boolean(applyResult.partialDelete),
            recheckBlockingRuns: applyResult.recheckBlockingRuns ?? [],
            reclaimedBytes: applyResult.reclaimedBytes,
            hadError: applyResult.hadError,
          },
        }
      : {}),
  };
}
