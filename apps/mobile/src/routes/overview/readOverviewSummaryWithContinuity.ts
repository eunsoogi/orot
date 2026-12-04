import type { holdOverviewSavedReportContinuity } from '../../generatedReports/overviewSavedReportContinuity';
import { stableJson } from '../../aiFeatures/integration/evidenceUtils';
import type { StartupReportHandoff } from './startupReportHandoff';
import { readOverviewHealthSummary } from './overviewHealthSummaryRead';

export async function readWithOverviewSummaryContinuity(
  open: Parameters<typeof readOverviewHealthSummary>[0],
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
    const storage = await open();
    if (!current()) return {};
    pending = await storage.holdContinuity?.(continuityInput);
    const original = startup?.summary;
    const matches = candidate
      ? original?.target.turnId === candidate.id &&
        stableJson(original.result.reference) ===
          stableJson(candidate.reference) &&
        (!candidate.revision ||
          candidate.revision === original.target.summary?.revision)
      : original !== undefined;
    if (
      startup &&
      matches &&
      storage.databaseOwner &&
      pending &&
      (await startup.admits(
        storage.databaseOwner,
        lease,
        continuityInput.scene,
        current,
      )) &&
      (await pending.admit()) &&
      current() &&
      startup.current()
    )
      return { value: original, continuity: pending };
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
