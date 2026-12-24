import type { LanguageModelRequest } from '@orot/model-runtime';
import { fitsKnownTaskCapacity } from './providerReportOutput';
import type { RuntimeContext } from './runtimeContext';
import { withNativeTools } from './scopedToolOffers';
import { compactSettledNativeReceipts } from './settledNativeReceipts';
import type { WorkflowState } from './state';

/** Only an offer that no longer fits the selected model changes. First shorten
 * settled receipts, so reading can go on. If that is not enough, close the reads
 * and answer from evidence already checked, instead of losing it to a provider
 * overflow. An answer that also overflows stays unchanged: the provider remains
 * the authority on its real capacity. A journaled request keeps its exact form.
 * The opening request follows the same rule when the app already checked evidence. */
export async function fitOverflowingNativeReads<TResult>(
  context: RuntimeContext<TResult>,
  state: WorkflowState,
  request: LanguageModelRequest,
  offered: LanguageModelRequest,
): Promise<LanguageModelRequest> {
  const { options } = context;
  if (
    !options.task.nativeEvidenceProgress ||
    !offered.tools?.length ||
    offered.toolChoice === 'required' ||
    !context.currentEvidence.items.length
  )
    return offered;
  const fits = (wire: LanguageModelRequest) =>
    fitsKnownTaskCapacity(options, wire, state.budget.contextWindowTokens);
  if (await fits(offered)) return offered;
  const compact = (wire: LanguageModelRequest) =>
    options.operationJournal
      ? wire
      : { ...wire, messages: compactSettledNativeReceipts(wire.messages) };
  const shortened = compact(offered);
  if (await fits(shortened)) return shortened;
  const closed = compact(withNativeTools(context, state, request, false, true));
  return (await fits(closed)) ? closed : offered;
}
