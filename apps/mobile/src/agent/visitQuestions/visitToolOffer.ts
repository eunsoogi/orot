import type { EvidenceSearchTool } from '@orot/agent-runtime';
import type { LanguageModelProvider } from '@orot/model-runtime';
import { offerConversationTools } from '../../conversationTools/conversationToolOffer';
import { unboundToolResults } from '../../conversationTools/offeredToolCompletion';

// None of the Visit settings policies admits external_medical results.
// A separate recipient grant for preflight cannot widen this model input.
export const visitQuestionToolOffer = (toolCalling = false) =>
  offerConversationTools({
    feature: 'visit-questions',
    model: { toolCalling },
    searchConsent: [],
  });

/** The bound tools and every other offered one with its declared result. */
export const visitToolOptions = (
  { capabilities }: Pick<LanguageModelProvider, 'capabilities'>,
  tools: readonly EvidenceSearchTool[],
) => ({
  tools,
  declaredResultTools: unboundToolResults(
    visitQuestionToolOffer(capabilities.toolCalling),
    tools,
  ),
});
