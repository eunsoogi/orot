import type { ApiKeyCardProvider } from '../providers/apiKey/apiKeyCardProvider';

/** OpenAI is not an `apiKeyProviders` routing entry: its key also serves voice and
 * calendar classification through the voice settings record. Only the card
 * description is declared here. The recipient names the company, because each OpenAI
 * feature reaches a differently named service; model selection names the exact one. */
export const openAIApiKeyCardProvider: ApiKeyCardProvider = {
  id: 'openai-api',
  displayName: 'OpenAI API',
  keyPageUrl: 'https://platform.openai.com/api-keys',
  recipient: 'OpenAI',
  unsupportedFeatures: [],
  subscriptionProduct: 'ChatGPT',
  billingEntity: 'OpenAI',
  // A project inference key cannot acquire the separate Admin reporting scope.
  notices: ['apiKeyCard.openAIKeyIssuance', 'apiKeyCard.openAIKeyUsage'],
  // The key is format-checked and stored; the vendor sees it on the next catalog load.
  verifies: false,
};
