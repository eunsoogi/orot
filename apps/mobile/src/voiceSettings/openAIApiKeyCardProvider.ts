import { openAIApiRecipient } from '../agent/execution/openAIApiIdentity';
import type { ApiKeyCardProvider } from '../providers/apiKey/apiKeyCardProvider';

/** OpenAI is not an `apiKeyProviders` routing entry: its key also serves voice and
 * calendar classification through the voice settings record. Only the card
 * description is declared here; the recipient is the one consent already uses.
 * No `mark`: brand logos wait for vendor permission, so the card shows the key icon. */
export const openAIApiKeyCardProvider: ApiKeyCardProvider = {
  id: 'openai-api',
  displayName: 'OpenAI API',
  keyPageUrl: 'https://platform.openai.com/api-keys',
  recipient: openAIApiRecipient,
  unsupportedFeatures: [],
  subscriptionProduct: 'ChatGPT',
  billingEntity: 'OpenAI',
  notices: [],
  // The key is format-checked and stored; the vendor sees it on the next catalog load.
  verifies: false,
};
