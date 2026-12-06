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
    documentationUrl: 'https://platform.claude.com/docs/en/api/overview',
    documentation: {
      conversation: 'https://platform.claude.com/docs/en/api/messages',
      structuredOutput:
        'https://platform.claude.com/docs/en/build-with-claude/structured-outputs',
      toolCalling:
        'https://platform.claude.com/docs/en/agents-and-tools/tool-use/overview',
      models: 'https://platform.claude.com/docs/en/api/models/list',
    },
    capabilities: sharedCapabilities,
    unsupportedFeatures: sharedUnsupported,
    connectionNotices: [],
    wire: anthropicMessagesWire,
  },
  {
    id: 'gemini-api',
    displayName: 'Gemini API',
    recipient: 'Google Gemini API',
    keychainService: 'com.orot.mobile.api-key.gemini.v1',
    subscriptionProduct: 'Gemini',
    documentationUrl: 'https://ai.google.dev/gemini-api/docs/api-key',
    documentation: {
      conversation: 'https://ai.google.dev/api/generate-content',
      structuredOutput:
        'https://ai.google.dev/gemini-api/docs/structured-output',
      toolCalling: 'https://ai.google.dev/gemini-api/docs/function-calling',
      models: 'https://ai.google.dev/api/models',
    },
    capabilities: sharedCapabilities,
    unsupportedFeatures: sharedUnsupported,
    // Gemini API Additional Terms: only Paid Services may serve EEA, Swiss or UK users.
    // https://aistudio.google.com/docs/terms
    connectionNotices: ['apiKeyProvider.paidRegionNotice'],
    wire: geminiGenerateContentWire,
  },
];

export function apiKeyProviderDescriptor(
  providerId: string,
): ApiKeyProviderDescriptor | undefined {
  return apiKeyProviders.find(descriptor => descriptor.id === providerId);
}
