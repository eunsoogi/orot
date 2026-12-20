import type { DailyReportContext } from '@orot/domain';
import { attestDailyReportHistoricalDisplay } from '../../storage/dailyReportHistoricalDisplayProof';
import type { DailyReportSave } from '../../storage/dailyReportStorageTypes';
import type { DailyReportRunInput } from './dailyReportTypes';

const closedCandidates = new WeakMap<DailyReportRunInput, () => boolean>();

/** The real generation run owns this witness. A native document/linked read
 * might use another source even if its final citation is absent; do not attest
 * any run that entered that owner. This observes dispatch without changing it. */
export function trackDailyReportHistoricalDispatch(
  input: DailyReportRunInput,
  calendarWasRead: boolean,
): DailyReportRunInput {
  if (calendarWasRead || input.conversationSupplement) return input;
  let requestedNativeOwner = false;
  const open = input.openNativeDailyDocumentOwner;
  const tracked: DailyReportRunInput = {
    ...input,
    ...(open && {
      openNativeDailyDocumentOwner: context => {
        requestedNativeOwner = true;
        return open(context);
      },
    }),
  };
  closedCandidates.set(
    tracked,
    () => !requestedNativeOwner && input.links?.consulted !== true,
  );
  return tracked;
}

/** Retrying persistence can reprove an equivalent snapshot, never grant a
 * receipt to a restored/manual candidate or to undeclared original inputs. */
export function withDailyReportHistoricalDisplay(
  input: DailyReportRunInput,
  value: DailyReportSave & { context: DailyReportContext },
) {
  const { result } = value;
  return closedCandidates.get(input)?.() &&
    result &&
    typeof result === 'object' &&
    'status' in result &&
    result.status === 'completed' &&
    'report' in result
    ? {
        ...value,
        historicalDisplayProof: attestDailyReportHistoricalDisplay({
          runId: value.runId,
          context: value.context,
          report: result.report,
        }),
      }
    : value;
}
