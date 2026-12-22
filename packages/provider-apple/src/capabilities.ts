import { REMOTE_LOOKUP_ANSWER_WATCHDOG, type LanguageModelCapabilities } from '@orot/model-runtime';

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
  // The kept session appends each turn after the instructions, tools and history.
  orderedConversationPrefix: true,
  toolChoiceNone: true,
  // Instructions, tools, response format and small-task instructions took 5,884 tokens
  // on the host when the template choice and the first reply were separate requests.
  // The question, its evidence and the reply need the rest.
  conversationTurnReserveTokens: 6_800,
  // Successful host requests took up to 119.6s to start with a cold or queued
  // model. Once text arrives, only a new nonempty snapshot extends the interval.
  lookupAnswerWatchdog: Object.freeze({ firstProgressMs: 150_000, progressGapMs: 20_000 }),
};

/** Private Cloud Compute runs the same native interface but processes the
 * request off the device, so it declares a remote processing location. */
export const APPLE_PCC_PROVIDER_CAPABILITIES: LanguageModelCapabilities = {
  ...sharedCapabilities,
  processing: 'remote',
  lookupAnswerWatchdog: REMOTE_LOOKUP_ANSWER_WATCHDOG,
  analysisContinuationContext: 'compact',
};
