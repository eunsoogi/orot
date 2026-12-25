import type { LanguageModelCapabilities } from '@orot/model-runtime';

const sharedCapabilities: LanguageModelCapabilities = {
  inputTypes: ['text'],
  streaming: true,
  structuredOutput: true,
  toolCalling: true,
  nativeToolIntegerMinimum: true,
  nativeVisitToolGuidance: true,
  canonicalHealthPrompt: true,
  requestControls: ['maxOutputTokens', 'temperature'],
  structuredOutputStreaming: true,
  orderedStructuredStream: true,
};

/** Both routes use the same cancellable snapshots. The processing declaration
 * remains a separate adapter policy. */
export const APPLE_PROVIDER_CAPABILITIES: LanguageModelCapabilities = {
  ...sharedCapabilities,
  processing: 'on-device',
  compactConversationPrompt: true,
  // The kept session appends each turn after the instructions, tools and history.
  orderedConversationPrefix: true,
  toolChoiceNone: true,
  // Instructions, tools, response format and small-task instructions took 5,884 tokens
  // on the host when the template choice and the first reply were separate requests.
  // The question, its evidence and the reply need the rest.
  conversationTurnReserveTokens: 6_800,
};

/** Private Cloud Compute runs the same native interface but processes the
 * request off the device, so it declares a remote processing location. */
export const APPLE_PCC_PROVIDER_CAPABILITIES: LanguageModelCapabilities = {
  ...sharedCapabilities,
  processing: 'remote',
  analysisContinuationContext: 'compact',
};
