import { isAcceptableApiKey } from '../providers/apiKey/apiKeyCredentialStore';
import type { ApiKeyAccountAdapter } from '../providers/apiKey/useApiKeyAccount';
import { voiceSettingsStore } from './voiceSettingsStore';

/** Adapts the existing voice settings record to the shared card. Storage, record
 * name and `accountRevision` stay as they are, so saved keys read without migration. */
export const openAIApiKeyAccountAdapter: ApiKeyAccountAdapter = {
  status: () => voiceSettingsStore.accountStatus(),
  async connect(key) {
    // Reject before touching storage so a typo never replaces a working key.
    if (!isAcceptableApiKey(key.trim()))
      return { status: 'failed', kind: 'invalid-key-format' };
    try {
      await voiceSettingsStore.setAccountKey(key);
      return { status: 'connected', modelCount: 0 };
    } catch {
      return { status: 'failed', kind: 'storage' };
    }
  },
  async disconnect() {
    try {
      await voiceSettingsStore.setAccountKey('');
      return { status: 'disconnected' };
    } catch {
      return { status: 'failed', kind: 'storage' };
    }
  },
};
