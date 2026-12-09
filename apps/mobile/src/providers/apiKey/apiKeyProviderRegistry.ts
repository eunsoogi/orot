import type { LanguageModelCapabilities } from '@orot/model-runtime';
import { anthropicMessagesWire } from './anthropicMessagesWire';
import { geminiGenerateContentWire } from './geminiGenerateContentWire';
import type {
  ApiKeyProviderDescriptor,
  ApiKeyUnsupportedFeature,
} from './apiKeyProviderTypes';

/** Both vendor connections expose the same verified surface: one non-streaming text
 * request with official tool calling and JSON-schema output. Anything else is listed
 * as unsupported so feature selection can refuse it explicitly. */
const sharedCapabilities: LanguageModelCapabilities = {
  inputTypes: ['text'],
  streaming: false,
  structuredOutput: true,
  structuredOutputStreaming: false,
  toolCalling: true,
  requestControls: ['maxOutputTokens', 'temperature'],
};

/** Anthropic API version 2026-10-21 rejects `temperature` on every model. */
const anthropicCapabilities: LanguageModelCapabilities = {
  ...sharedCapabilities,
  requestControls: ['maxOutputTokens'],
};

const sharedUnsupported: readonly ApiKeyUnsupportedFeature[] = [
  'streaming',
  'imageInput',
  'voice',
  'calendarClassification',
  'publicWebSearch',
];

/** The closed registry of API-key vendors. Feature code resolves a provider through
 * this table instead of branching on vendor names; an unknown id resolves to nothing,
 * so it can never acquire a data-transfer grant. */
export const apiKeyProviders: readonly ApiKeyProviderDescriptor[] = [
  {
    id: 'anthropic-api',
    displayName: 'Claude API',
    recipient: 'Anthropic Claude API',
    keychainService: 'com.orot.mobile.api-key.anthropic.v1',
    subscriptionProduct: 'Claude',
    billingEntity: 'Anthropic',
    documentationUrl: 'https://platform.claude.com/docs/en/api/overview',
    // https://platform.claude.com/docs/en/get-api-key links this page directly.
    keyPageUrl: 'https://platform.claude.com/keys/api-keys',
    documentation: {
      conversation: 'https://platform.claude.com/docs/en/api/messages',
      structuredOutput:
        'https://platform.claude.com/docs/en/build-with-claude/structured-outputs',
      toolCalling:
        'https://platform.claude.com/docs/en/agents-and-tools/tool-use/overview',
      models: 'https://platform.claude.com/docs/en/api/models/list',
    },
    capabilities: anthropicCapabilities,
    unsupportedFeatures: sharedUnsupported,
    connectionNotices: [],
    selectionNotices: [],
    wire: anthropicMessagesWire,
  },
  {
    id: 'gemini-api',
    displayName: 'Gemini API',
    recipient: 'Google Gemini API',
    keychainService: 'com.orot.mobile.api-key.gemini.v1',
    subscriptionProduct: 'Gemini',
    billingEntity: 'Google',
    documentationUrl: 'https://ai.google.dev/gemini-api/docs/api-key',
    // The "Create or view a Gemini API Key" button on https://aistudio.google.com/docs/api-key.
    keyPageUrl: 'https://aistudio.google.com/apikey',
    documentation: {
      conversation: 'https://ai.google.dev/api/generate-content',
      structuredOutput:
        'https://ai.google.dev/gemini-api/docs/structured-output',
      toolCalling: 'https://ai.google.dev/gemini-api/docs/function-calling',
      models: 'https://ai.google.dev/api/models',
    },
    capabilities: sharedCapabilities,
    unsupportedFeatures: sharedUnsupported,
    // Gemini API Additional Terms (https://aistudio.google.com/docs/terms): only Paid
    // Services may serve EEA, Swiss or UK users, and Unpaid Services content may be
    // human-reviewed, so health records need a billing-linked key.
    connectionNotices: ['apiKeyCard.paidRegion', 'apiKeyCard.freeTier'],
    selectionNotices: ['apiKeyProvider.selectionFreeTier'],
    wire: geminiGenerateContentWire,
  },
];

export function apiKeyProviderDescriptor(
  providerId: string,
): ApiKeyProviderDescriptor | undefined {
  return apiKeyProviders.find(descriptor => descriptor.id === providerId);
}

/** Whether a selected provider may serve an app feature. Providers outside this
 * registry keep their own established rules; a registry vendor serves only features
 * its descriptor does not list as unsupported, so the settings copy and the actual
 * routing read the same value. */
export function providerSupportsApiKeyFeature(
  providerId: string | undefined,
  feature: ApiKeyUnsupportedFeature,
): boolean {
  const descriptor = providerId
    ? apiKeyProviderDescriptor(providerId)
    : undefined;
  return !descriptor?.unsupportedFeatures.includes(feature);
}
