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
};

/** Ordered local snapshots allow an opted-in task to stop this one generation.
 * This guidance never grants access to a source or a tool. */
export const APPLE_PROVIDER_CAPABILITIES: LanguageModelCapabilities = {
  ...sharedCapabilities,
  orderedStructuredStream: true,
  processing: 'on-device',
  lookupAnswerWatchdog: true,
};

/** Private Cloud Compute runs the same native interface but processes the
 * request off the device, so it declares a remote processing location. */
export const APPLE_PCC_PROVIDER_CAPABILITIES: LanguageModelCapabilities = {
  ...sharedCapabilities,
  processing: 'remote',
  lookupAnswerWatchdog: undefined,
};
