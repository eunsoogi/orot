import { OPENAI_RESPONSES_PROVIDER_ID } from '../openAiResponses/openAiResponsesIdentity';
import { isGenericGeminiSelection } from '../apiKey/closedDecisions/identity';

/** An old general-model choice cannot authorize the closed classification route. */
export function requiresClassificationReselection(
  providerId: string,
  modelId: string,
) {
  return (
    providerId === OPENAI_RESPONSES_PROVIDER_ID ||
    isGenericGeminiSelection(providerId, modelId)
  );
}
