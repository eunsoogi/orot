import { mockKeychain } from '../testSupport/mockApiKeychain';
import { apiKeyProviders } from '../apiKeyProviderRegistry';
import { apiKeyCredentialStore } from '../apiKeyCredentialStore';
import {
  loadApiKeyCatalogOptions,
  loadApiKeySelectionOptions,
} from '../apiKeySelectionOptions';
import { resolveSelectedAiProvider } from '../../../aiFeatures/integration/provider';
import { settingsConsentRecipient } from '../../../agent/execution/settingsConsentRecipient';
import { settingsConsentCredential } from '../../../agent/execution/settingsConsentCredential';
import { apiKeyCredentialMutation } from '../apiKeyCredentialMutation';
import {
  syntheticAnthropicModel,
  syntheticApiHttp,
} from '../testSupport/syntheticApiHttp';
import type { ProviderSelectionStore } from '../../selection/types';

const [anthropic, gemini] = apiKeyProviders;
const claudeCatalog = {
  status: 200,
  json: {
    data: [
      syntheticAnthropicModel('claude-synthetic', {
        display_name: 'Claude Synthetic',
      }),
    ],
  },
};
const geminiCatalog = {
  status: 200,
  json: {
    models: [
      {
        name: 'models/gemini-4-carbon',
        displayName: 'Gemini Synthetic',
        supportedGenerationMethods: ['generateContent'],
      },
    ],
  },
};
const selectionStore = (
  providerId: string,
  modelId: string,
): ProviderSelectionStore => ({
  load: async () => ({ providerId, modelId }),
  save: async () => undefined,
  clear: async () => undefined,
});

beforeEach(async () => {
  mockKeychain.items.clear();
  for (const descriptor of apiKeyProviders)
    await apiKeyCredentialStore(descriptor).removeKey();
});

describe('data-transfer boundaries per API vendor', () => {
  it('names each vendor as the exact recipient and refuses unknown providers', () => {
    expect(settingsConsentRecipient('anthropic-api')).toBe(
      'Anthropic Claude API',
    );
    expect(settingsConsentRecipient('gemini-api')).toBe('Google Gemini API');
    expect(settingsConsentRecipient('other-api')).toBeNull();
    expect(apiKeyCredentialMutation('other-api')).toBeUndefined();
  });

  it('gives each vendor its own credential epoch so a grant never transfers', async () => {
    expect(await settingsConsentCredential('anthropic-api')).toBeNull();
    await apiKeyCredentialStore(anthropic!).saveKey('synthetic-claude-key');
    await apiKeyCredentialStore(gemini!).saveKey('synthetic-gemini-key');
    const claude = await settingsConsentCredential('anthropic-api');
    const google = await settingsConsentCredential('gemini-api');
    expect(claude?.epoch).toMatch(/^[a-f0-9]{64}$/);
    expect(google?.epoch).toMatch(/^[a-f0-9]{64}$/);
    expect(claude!.epoch).not.toBe(google!.epoch);
    // Replacing one vendor's key invalidates only that vendor's consent identity.
    await apiKeyCredentialStore(gemini!).saveKey('synthetic-gemini-key-2');
    expect(google!.isCurrent()).toBe(false);
    expect(claude!.isCurrent()).toBe(true);
    expect((await settingsConsentCredential('gemini-api'))!.epoch).not.toBe(
      google!.epoch,
    );
  });

  it('loads grouped options only for connected vendors, each bound to its recipient', async () => {
    await apiKeyCredentialStore(anthropic!).saveKey('synthetic-claude-key');
    const http = syntheticApiHttp(claudeCatalog);
    const loaded = await loadApiKeySelectionOptions({
      transport: http.transport,
      explicitRefreshProvider: anthropic!.id,
    });
    expect(loaded.states).toEqual({
      'anthropic-api': { status: 'ready' },
      'gemini-api': { status: 'disconnected' },
    });
    expect(loaded.options).toHaveLength(1);
    expect(loaded.options[0]).toMatchObject({
      modelId: 'claude-synthetic',
      displayName: 'Claude Synthetic',
      privacyBoundary: 'selected-context-remote',
      recipient: 'Anthropic Claude API',
      catalogGroup: { id: 'anthropic-api', title: 'Anthropic API' },
    });
  });

  it('resolves a saved vendor model with its own recipient and never substitutes', async () => {
    await apiKeyCredentialStore(anthropic!).saveKey('synthetic-claude-key');
    await apiKeyCredentialStore(gemini!).saveKey('synthetic-gemini-key');
    const loadFor =
      (
        reply:
          | typeof claudeCatalog
          | typeof geminiCatalog
          | { status: number; json: unknown },
      ) =>
      (descriptor: NonNullable<typeof anthropic>) =>
        loadApiKeyCatalogOptions(descriptor, {
          transport: syntheticApiHttp(reply).transport,
          explicitRefreshProvider: descriptor.id,
        });
    const claude = await resolveSelectedAiProvider({
      selectionStore: selectionStore('anthropic-api', 'claude-synthetic'),
      loadApiKeyOptions: loadFor(claudeCatalog),
    });
    expect(claude).toMatchObject({
      status: 'ready',
      modelId: 'claude-synthetic',
      recipient: 'Anthropic Claude API',
      remoteProcessing: true,
    });
    const google = await resolveSelectedAiProvider({
      selectionStore: selectionStore('gemini-api', 'gemini-4-carbon'),
      loadApiKeyOptions: loadFor(geminiCatalog),
    });
    expect(google).toMatchObject({
      status: 'ready',
      recipient: 'Google Gemini API',
    });
    // A removed option never substitutes; a failed refresh keeps the last successful same-account result.
    expect(
      await resolveSelectedAiProvider({
        selectionStore: selectionStore('anthropic-api', 'claude-removed'),
        loadApiKeyOptions: loadFor(claudeCatalog),
      }),
    ).toEqual({ status: 'unavailable' });
    expect(
      await resolveSelectedAiProvider({
        selectionStore: selectionStore('gemini-api', 'gemini-4-carbon'),
        loadApiKeyOptions: loadFor({ status: 503, json: {} }),
      }),
    ).toMatchObject({ status: 'ready', modelId: 'gemini-4-carbon' });
    await apiKeyCredentialStore(gemini!).saveKey('synthetic-key-rotated');
    expect(
      await resolveSelectedAiProvider(
        { selectionStore: selectionStore('gemini-api', 'gemini-4-carbon') },
        undefined,
        'conversation-text',
      ),
    ).toEqual({ status: 'unavailable' });
  });

  it('never sends a replaced key under an option loaded for the previous key', async () => {
    const store = apiKeyCredentialStore(gemini!);
    await store.saveKey('synthetic-gemini-key');
    const http = syntheticApiHttp(geminiCatalog);
    const { options } = await loadApiKeySelectionOptions({
      providers: [gemini!],
      transport: http.transport,
      explicitRefreshProvider: gemini!.id,
    });
    await store.saveKey('synthetic-gemini-key-2');
    const result = await options[0]!.provider.generate({
      messages: [{ role: 'user', content: 'Synthetic question.' }],
    });
    expect(!result.ok && result.error.code).toBe('credential_unavailable');
    expect(http.requests).toHaveLength(1);
  });
});
