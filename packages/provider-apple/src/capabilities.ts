import type { LanguageModelCapabilities } from '@orot/model-runtime';

/** Capabilities of the on-device Apple Foundation Models route. Content stays on
 * this device; that location grants no app-data access by itself. */
export const APPLE_PROVIDER_CAPABILITIES: LanguageModelCapabilities = {
  inputTypes: ['text'],
  streaming: true,
  structuredOutput: true,
  toolCalling: true,
  nativeToolIntegerMinimum: true,
  nativeVisitToolGuidance: true,
  canonicalHealthPrompt: true,
  requestControls: ['maxOutputTokens', 'temperature'],
  structuredOutputStreaming: true,
  processing: 'on-device',
  lookupAnswerWatchdog: true,
};

/** Private Cloud Compute runs the same native interface but processes the
 * request off the device, so it declares a remote processing location. */
export const APPLE_PCC_PROVIDER_CAPABILITIES: LanguageModelCapabilities = {
  ...APPLE_PROVIDER_CAPABILITIES,
  processing: 'remote',
  lookupAnswerWatchdog: undefined,
};
