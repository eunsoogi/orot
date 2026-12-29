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
  orderedConversationPrefix: true,
};

/** Both routes use the same cancellable snapshots. The processing declaration
 * remains a separate adapter policy. */
export const APPLE_PROVIDER_CAPABILITIES: LanguageModelCapabilities = {
  ...sharedCapabilities,
  processing: 'on-device',
  compactConversationPrompt: true,
  toolChoiceNone: true,
  // Instructions, tools, response format and small-task instructions took 5,884 tokens
  // on the host with 6 tools. With the shared list of 20 tools they are estimated, not
  // yet counted, at about 6,330. The question, its evidence and the reply need the rest.
  conversationTurnReserveTokens: 6_800,
};

/** Private Cloud Compute runs the same native interface but processes the
 * request off the device, so it declares a remote processing location. */
export const APPLE_PCC_PROVIDER_CAPABILITIES: LanguageModelCapabilities = {
  ...sharedCapabilities,
  processing: 'remote',
  analysisContinuationContext: 'compact',
};
