import type { LanguageModelRequest } from '@orot/model-runtime';
import { AnalysisContextBudgetError } from '@orot/agent-runtime';
import { DailyReadContinuationBudgetError } from './dailyReportContextBudget';
import type { DailyReportOpenNativeDocumentOwner } from './dailyReportTypes';
import { stableJson } from './evidenceUtils';
import { compactSettledDailyLinkIds } from './dailyReportLinkedHistory';
import { compactDailyReadGuide } from './dailyReportModelPrompt';

type NativeDispatch = NonNullable<
  ReturnType<DailyReportOpenNativeDocumentOwner>
>['dispatch'];
type PendingCall = { readonly id: string; readonly stamp: string };

/** Only the producer's exact last pair can nominate another native dispatch. */
function pendingResultOf(
  request: LanguageModelRequest,
  expected?: PendingCall,
) {
  if (!expected) return;
  const item = request.messages.at(-1);
  const assistant = request.messages.at(-2);
  if (
    item?.role !== 'tool' ||
    item.toolCallId !== expected.id ||
    assistant?.role !== 'assistant' ||
    assistant.content !== '' ||
    assistant.toolCalls?.length !== 1 ||
    stableJson(assistant.toolCalls[0]) !== expected.stamp
  )
    return;
  return item;
}

/** Every request, including the fresh quote stage, must prove the exact
 * immutable offer and the current native document owner just before dispatch. */
export function dailyScopedReadDispatch(
  owns: (signal: AbortSignal) => boolean,
  admit: (offer: LanguageModelRequest) => void,
  dispatch: NativeDispatch,
  sdkDefault = false,
) {
  let hadDispatch = false;
  let lastCall: PendingCall | undefined;
  const delivered = new Set<string>();
  return async (
    request: LanguageModelRequest,
    signal: AbortSignal,
    reprove: () => Promise<boolean>,
  ) => {
    if (!owns(signal)) return;
    const pendingResult = pendingResultOf(request, lastCall);
    const compact = () => {
      const alias = compactSettledDailyLinkIds(request.messages, delivered);
      const messages = compactDailyReadGuide(alias);
      return messages === request.messages ? request : { ...request, messages };
    };
    // On the selected SDK route use the proven identical continuation's
    // shorter representation without testing a guessed input/output reserve.
    // No fresh quote or unpaired request can nominate an older receipt.
    let offer =
      sdkDefault && hadDispatch && pendingResult ? compact() : request;
    try {
      admit(offer);
    } catch (error) {
      if (!hadDispatch || !(error instanceof AnalysisContextBudgetError))
        throw error;
      if (!pendingResult) throw new DailyReadContinuationBudgetError();
      const alternate = compact();
      if (alternate === request || sdkDefault)
        throw new DailyReadContinuationBudgetError();
      // One smaller build of the same offer, not a retry of any provider call.
      // Do not change a fact, argument, pending ID, result, limit or tool set.
      offer = alternate;
      try {
        admit(offer);
      } catch (compactedError) {
        if (compactedError instanceof AnalysisContextBudgetError)
          throw new DailyReadContinuationBudgetError();
        throw compactedError;
      }
    }
    const stamp = stableJson(offer);
    const current = () => owns(signal) && stableJson(offer) === stamp;
    let sampled = false;
    let admitted = false;
    const response = await dispatch(offer, signal, async () => {
      if (sampled || !current()) return false;
      sampled = true;
      admitted = !!(await reprove()) && current();
      return admitted;
    });
    hadDispatch ||= admitted;
    if (!admitted || !current()) return;
    if (pendingResult) delivered.add(pendingResult.toolCallId);
    const next =
      response.finishReason === 'tool_calls' && response.toolCalls.length === 1
        ? response.toolCalls[0]
        : undefined;
    lastCall = next ? { id: next.id, stamp: stableJson(next) } : undefined;
    return response;
  };
}
