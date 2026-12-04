import type { SqlDatabase } from '@orot/storage';
import type { holdOverviewSavedReportContinuity } from '../../generatedReports/overviewSavedReportContinuity';
import { stableJson } from '../../aiFeatures/integration/evidenceUtils';
import type { StartupReportHandoff } from './startupReportHandoff';
import { readOverviewHealthSummary } from './overviewHealthSummaryRead';

export async function readWithOverviewSummaryContinuity(
  open: (
    reusableOwner?: SqlDatabase,
  ) => ReturnType<Parameters<typeof readOverviewHealthSummary>[0]>,
  lease: Parameters<typeof readOverviewHealthSummary>[1],
  candidate: Parameters<typeof readOverviewHealthSummary>[2],
  current: () => boolean,
  continuityInput: Omit<
    Parameters<typeof holdOverviewSavedReportContinuity>[0],
    'database'
  >,
  startup?: StartupReportHandoff,
) {
  if (!current()) return {};
  let pending: ReturnType<typeof holdOverviewSavedReportContinuity>;
  try {
    const original = startup?.summary;
    const matches = candidate
      ? original?.target.turnId === candidate.id &&
        stableJson(original.result.reference) ===
          stableJson(candidate.reference) &&
        (!candidate.revision ||
          candidate.revision === original.target.summary?.revision)
      : original !== undefined;
    const reusable =
      matches && startup?.matchesLease(lease) && startup.current()
        ? startup
        : undefined;
    const storage = await open(reusable?.database);
    if (!current()) return {};
    // A startup result already read this exact owner and tracks committed
    // invalidations. Bind the live reader without SQL schema/version probes.
    if (
      reusable &&
      storage.databaseOwner &&
      reusable.matchesSummaryOwner(storage.databaseOwner, lease)
    ) {
      pending = await storage.holdContinuity?.(continuityInput, true);
      if (pending && (await pending.admit()) && current() && reusable.current())
        return { value: original, continuity: pending };
      pending?.dispose();
    }
    pending = await storage.holdContinuity?.(continuityInput);
    const value = await readOverviewHealthSummary(
      async () => storage,
      lease,
      candidate,
      current,
    );
    if (
      value?.status === 'saved' &&
      pending &&
      (await pending.admit()) &&
      current()
    )
      return { value, continuity: pending };
    pending?.dispose();
    return { value };
  } catch (error) {
    pending?.dispose();
    throw error;
  }
}
