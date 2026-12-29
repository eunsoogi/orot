import { sameAnalysisInput } from './analysisInputOwner';
import type {
  DailyReportFailureCode,
  DailyReportRunInput,
} from './dailyReportTypes';

type Pause = NonNullable<DailyReportRunInput['pauseBeforeOpening']>;
type Arguments = Parameters<Pause>;

/** The selection a prepared report goes on with, after a pause if there was one. */
export async function continueDailyReport(
  input: Pick<
    DailyReportRunInput,
    'pauseBeforeOpening' | 'conversationSupplement'
  >,
  request: Arguments[0],
  selected: Arguments[1],
  snapshot: Arguments[2],
  calendar: Arguments[3],
  runId: string,
) {
  const supplement = input.conversationSupplement;
  const resumed = await input.pauseBeforeOpening?.(
    request,
    selected,
    snapshot,
    calendar,
    runId,
    supplement,
  );
  if (!resumed || resumed === true)
    return {
      status: 'ready' as const,
      selected,
      failure: async (code: DailyReportFailureCode) => code,
    };
  if (resumed.status === 'failed') return resumed;
  // An observation may only accompany the model that received the image.
  if (supplement && !sameAnalysisInput(selected, resumed.selected))
    return { status: 'failed' as const, code: 'error' as const };
  return {
    status: 'ready' as const,
    selected: resumed.selected,
    // Only the person's stop ends the signal. Any other end of a resumed report
    // is a refusal, so it must not read as a stop.
    failure: async (code: DailyReportFailureCode) =>
      code === 'cancelled' && !request.signal.aborted
        ? resumed.refusal()
        : code,
  };
}
