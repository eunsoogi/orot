import { stableJson } from './evidenceUtils';
import type { prepareReportCalendar } from './dailyReportSystemCalendar';
import type { DailyReportRunInput } from './dailyReportTypes';

/** After an atomic save, a Calendar range that no longer revalidates is
 * settled by rereading the saved run. Returns a failure code, or nothing. */
export async function settleCalendarAfterSave(
  external: Awaited<ReturnType<typeof prepareReportCalendar>> | undefined,
  saved: {
    publicationCurrent: () => boolean;
    context: {
      identity: Parameters<DailyReportRunInput['storage']['lookup']>[0];
    };
  },
  input: Pick<DailyReportRunInput, 'storage'>,
  runId: string,
  signal: AbortSignal,
) {
  if (!external || (await external.snapshot.revalidate(signal))) return;
  if (!saved.publicationCurrent()) return 'cancelled' as const;
  const reread = await input.storage.lookup(saved.context.identity, signal);
  if (!saved.publicationCurrent()) return 'cancelled' as const;
  if (
    reread.status !== 'saved' ||
    reread.runId !== runId ||
    stableJson(reread.context) !== stableJson(saved.context)
  )
    return 'source_unconfirmed_after_dispatch' as const; // Route rechecks it.
}
