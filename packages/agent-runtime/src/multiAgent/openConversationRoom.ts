import type { LanguageModelProvider, LanguageModelRequest } from '@orot/model-runtime';
import { ANALYSIS_RESPONSE_RESERVE } from './analysisContextBudget';
import type { ConversationHistorySizingOwner } from './conversationHistorySizing';
import { NATIVE_ENVELOPE_RESERVE, nativeTokenMeter } from './nativeContextTokens';

/** Whether a request without a completed read may continue the context that its
 * provider still holds, unmeasured. A count would drop that context, so it is left
 * out only when it could not change the request: no earlier turn may give way, or
 * known counts and a ceiling for new text already leave the room for a reply. After a read the caller always counts: a full window
 * would end a reply that already began. */
export async function continuesWithoutCount(
  provider: LanguageModelProvider,
  owner: ConversationHistorySizingOwner | undefined,
  wire: LanguageModelRequest,
  window: number,
): Promise<boolean> {
  if (!provider.continuesConversation?.()) return false;
  if (owner?.compactible?.() === false) return true;
  const tokens = nativeTokenMeter(provider)?.requestCeiling(wire);
  return (
    tokens !== undefined &&
    tokens + ANALYSIS_RESPONSE_RESERVE + NATIVE_ENVELOPE_RESERVE <= window &&
    (await owner?.withinTurnRoom?.()) === true
  );
}
