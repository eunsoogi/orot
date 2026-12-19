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

/** Both routes use the same cancellable snapshots. The lookup watchdog
 * and the processing declaration remain separate adapter policies. */
export const APPLE_PROVIDER_CAPABILITIES: LanguageModelCapabilities = {
  ...sharedCapabilities,
  processing: 'on-device',
  compactConversationPrompt: true,
  lookupAnswerWatchdog: true,
};

/** Private Cloud Compute runs the same native interface but processes the
 * request off the device, so it declares a remote processing location. */
export const APPLE_PCC_PROVIDER_CAPABILITIES: LanguageModelCapabilities = {
  ...sharedCapabilities,
  processing: 'remote',
  analysisContinuationContext: 'compact',
  lookupAnswerWatchdog: undefined,
};
