// Pure dry-run policy for production validation caches; it performs no I/O or deletions.
export const PRODUCTION_CACHE_PREFIX = 'orot-ios-production-v1-';
export const PRODUCTION_CACHE_REF = 'refs/heads/main';
export const PRODUCTION_CACHE_CONSUMER_WORKFLOWS = Object.freeze([
  '.github/workflows/e2e-test.yml',
  '.github/workflows/ios-production-validation.yml',
]);
const NON_CONSUMER_NAMES = (
  'cancel-stale-ios-focused.yml code-quality.yml duplication-report.yml ios-calendar-tests.yml ' +
  'ios-candidate.yml ios-compile.yml ios-debug-tests.yml ios-focused-selection.yml ios-focused.yml ' +
  'ios-full-selection.yml ios-navigation-tests.yml ios-oauth-build.yml ios-oauth-execution.yml ' +
  'ios-question-tests.yml ios-recording-tests.yml ios-release-tests.yml ios-required-statuses.yml ' +
  'ios-test-completeness.yml ios-test-products-build.yml policy-check.yml release.yml ' +
  'unit-test-lane.yml unit-test.yml version-pr.yml'
).split(' ');
export const VERIFIED_NON_CONSUMER_WORKFLOWS = Object.freeze(
  NON_CONSUMER_NAMES.map((name) => `.github/workflows/${name}`),
);
export const ACTIVE_RUN_STATUSES = Object.freeze(
  'in_progress queued waiting pending requested action_required'.split(' '),
);

const REPOSITORY_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const MANAGED_KEY_PATTERN =
  /^orot-ios-production-v1-[A-Za-z0-9._-]+-[A-Za-z0-9._-]+-macos-[A-Za-z0-9._-]+-xcode-[a-f0-9]{64}-platform-[a-f0-9]{64}-source-[a-f0-9]{64}$/;
const ISO_UTC_OR_OFFSET_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
const POSITIVE_INT_STRING_PATTERN = /^[1-9]\d*$/;
const isNonNegInt = (v) => Number.isSafeInteger(v) && v >= 0;
const isPosInt = (v) => Number.isSafeInteger(v) && v > 0;
const isManagedKey = (e) => typeof e?.key === 'string' && e.key.startsWith(PRODUCTION_CACHE_PREFIX);
const sumBytes = (list) =>
  list.reduce((s, e) => s + (isNonNegInt(e?.sizeInBytes) ? e.sizeInBytes : 0), 0);

export function isManagedProductionCacheKey(key) {
  return typeof key === 'string' && MANAGED_KEY_PATTERN.test(key);
}

/** Accept epoch ms integers or explicit-zone ISO timestamps so ordering never depends on host TZ. */
export function parseTimestampMs(value) {
  if (typeof value === 'number') return isPosInt(value) ? value : null;
  if (typeof value !== 'string' || !ISO_UTC_OR_OFFSET_PATTERN.test(value)) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function summarizeStorage(inv, managed, unrelated, evict) {
  const managedBytesBefore = sumBytes(managed);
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

function makePlan(blocked, reason, ctx, retained = null, evict = []) {
  return {
    mode: 'dry-run',
    deletionAuthorized: false,
    blocked,
    reason,
    retained,
    evict,
    evictIds: evict.map((entry) => entry.id),
    outOfScopeCount: ctx.outOfScope.length,
    blockingRuns: ctx.blockingRuns,
    nonConsumerActiveRuns: ctx.nonConsumerActiveRuns,
    selfRuns: ctx.selfRuns,
    storage: summarizeStorage(ctx.inventory, ctx.managed, ctx.unrelated, evict),
  };
}

function classifyActiveRuns(activeRuns, expectedRepository, currentRunId, nonConsumers) {
  const nonConsumerSet = new Set(nonConsumers ?? VERIFIED_NON_CONSUMER_WORKFLOWS);
  for (const consumer of PRODUCTION_CACHE_CONSUMER_WORKFLOWS) nonConsumerSet.delete(consumer);
  const validSelfId =
    currentRunId != null && POSITIVE_INT_STRING_PATTERN.test(String(currentRunId));
  const blockingRuns = [];
  const nonConsumerActiveRuns = [];
  const selfRuns = [];
  const out = (errorReason = null) => ({
    errorReason,
    blockingRuns,
    nonConsumerActiveRuns,
    selfRuns,
  });
  for (const run of activeRuns.runs) {
    if (run?.repository && run.repository !== expectedRepository)
      return out('active_run_repository_mismatch');
    if (run?.status === 'completed') continue;
    const status = run?.status ?? 'unknown';
    const path = run?.path;
    const isSelf =
      validSelfId &&
      String(run?.id) === String(currentRunId) &&
      path === '.github/workflows/e2e-test.yml';
    if (isSelf && selfRuns.length === 0) selfRuns.push({ id: run.id, path, status });
    else if (PRODUCTION_CACHE_CONSUMER_WORKFLOWS.includes(path)) {
      blockingRuns.push({
        id: run?.id ?? null,
        path,
        status,
        kind: isSelf ? 'duplicate_self_run' : 'consumer',
      });
    } else if (typeof path === 'string' && nonConsumerSet.has(path)) {
      nonConsumerActiveRuns.push({ id: run?.id ?? null, path, status });
    } else {
      blockingRuns.push({
        id: run?.id ?? null,
        path: path ?? 'unknown',
        status,
        kind: 'unknown_workflow',
      });
    }
  }
  return out();
}

function validateManagedEntry(entry, expectedRepository) {
  if (entry.owned !== true || (entry.repository && entry.repository !== expectedRepository))
    return 'unverified_ownership';
  if (entry.active !== false) return 'active_reader_or_writer';
  if (entry.upload !== 'success') return 'upload_not_succeeded';
  if (entry.usable !== true) return 'unusable_partial_build';
  if (!isManagedProductionCacheKey(entry.key)) return 'malformed_managed_key';
  if (!isPosInt(entry.id)) return 'invalid_cache_id';
  if (parseTimestampMs(entry.createdAt) === null) return 'invalid_created_at';
  if (!isPosInt(entry.sizeInBytes)) return 'partial_empty_cache';
  return null;
}

/**
 * Return a fail-closed dry-run retention plan for main-ref production validation caches.
 * Missing, incomplete, active, or unverified evidence preserves every entry.
 */
export function planProductionCacheRetention(input) {
  const {
    expectedRepository,
    inventory,
    activeRuns,
    saveOutcome,
    receiptOutcome,
    expectedRetainedKey,
  } = input ?? {};
  const entries = Array.isArray(inventory?.entries) ? inventory.entries : [];
  const ctx = {
    inventory,
    managed: entries.filter((e) => isManagedKey(e) && e.ref === PRODUCTION_CACHE_REF),
    unrelated: entries.filter((e) => typeof e?.key === 'string' && !isManagedKey(e)),
    outOfScope: entries.filter((e) => isManagedKey(e) && e.ref !== PRODUCTION_CACHE_REF),
    blockingRuns: [],
    nonConsumerActiveRuns: [],
    selfRuns: [],
  };
  const guards = [
    [
      typeof expectedRepository !== 'string' || !REPOSITORY_PATTERN.test(expectedRepository),
      'invalid_expected_repository',
    ],
    [inventory?.complete !== true || !Array.isArray(inventory.entries), 'incomplete_inventory'],
    [inventory?.repository !== expectedRepository, 'unowned_repository'],
    [saveOutcome === 'failure' || saveOutcome === 'cancelled', 'upload_failed'],
    [receiptOutcome !== undefined && receiptOutcome !== 'success', 'validation_incomplete'],
    [saveOutcome !== undefined && !['success', 'hit'].includes(saveOutcome), 'save_not_verified'],
    [activeRuns?.complete !== true || !Array.isArray(activeRuns.runs), 'incomplete_active_runs'],
  ];
  const failedGuard = guards.find(([failed]) => failed);
  if (failedGuard) return makePlan(true, failedGuard[1], ctx);

  const { errorReason, ...runMeta } = classifyActiveRuns(
    activeRuns,
    expectedRepository,
    input.currentRunId,
    input.nonConsumerWorkflowPaths,
  );
  Object.assign(ctx, runMeta);
  if (errorReason) return makePlan(true, errorReason, ctx);
  if (runMeta.blockingRuns.length > 0) return makePlan(true, 'active_runs_present', ctx);

  const seenIds = new Set();
  const managed = [];
  for (const entry of inventory.entries) {
    if (typeof entry?.key !== 'string') return makePlan(true, 'invalid_cache_entry', ctx);
    if (isPosInt(entry.id)) {
      if (seenIds.has(entry.id)) return makePlan(true, 'duplicate_cache_id', ctx);
      seenIds.add(entry.id);
    }
    if (!isManagedKey(entry) || entry.ref !== PRODUCTION_CACHE_REF) continue;
    const error = validateManagedEntry(entry, expectedRepository);
    if (error) return makePlan(true, error, ctx);
    managed.push({ ...entry, createdAtMs: parseTimestampMs(entry.createdAt) });
  }
  ctx.managed = managed;
  if (managed.length === 0) {
    return expectedRetainedKey
      ? makePlan(true, 'expected_retained_key_missing', ctx)
      : makePlan(false, 'no_managed_entries', ctx);
  }
  const sorted = [...managed].sort((a, b) => b.createdAtMs - a.createdAtMs);
  if (sorted.length > 1 && sorted[0].createdAtMs === sorted[1].createdAtMs) {
    return makePlan(true, 'concurrent_save_timestamp_tie', ctx);
  }
  const [newest, ...older] = sorted;
  if (expectedRetainedKey && newest.key !== expectedRetainedKey) {
    return makePlan(true, 'expected_retained_key_not_newest', ctx);
  }
  ctx.managed = sorted;
  return makePlan(
    false,
    older.length === 0 ? 'already_bounded' : 'dry_run_candidates_identified',
    ctx,
    newest,
    older,
  );
}

export function supersededProductionCaches(inventory, options = {}) {
  return planProductionCacheRetention({
    expectedRepository: options.expectedRepository ?? inventory?.repository ?? '',
    inventory,
    activeRuns: options.activeRuns ?? inventory?.activeRuns,
    ...options,
  }).evictIds;
}
