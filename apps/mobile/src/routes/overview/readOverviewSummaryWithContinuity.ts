import type { holdOverviewSavedReportContinuity } from '../../generatedReports/overviewSavedReportContinuity';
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
) {
  let pending: ReturnType<typeof holdOverviewSavedReportContinuity>;
  try {
    const value = await readOverviewHealthSummary(
      async () => {
        const storage = await open();
        if (current())
          pending = await storage.holdContinuity?.(continuityInput);
        return storage;
      },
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
