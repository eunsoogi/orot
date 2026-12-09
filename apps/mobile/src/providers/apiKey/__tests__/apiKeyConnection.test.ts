import { apiKeyProviders } from '../apiKeyProviderRegistry';
import { createApiKeyCredentialStore } from '../apiKeyCredentialStore';
import {
  checkApiKeyConnection,
  connectApiKey,
  disconnectApiKey,
} from '../apiKeyConnection';
import { apiKeyConnectionError } from '../useApiKeyAccount';
import {
  syntheticApiHttp,
  syntheticKeychain,
} from '../testSupport/syntheticApiHttp';

const mockKeychain = syntheticKeychain();
jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'device-only' },
  getGenericPassword: (...args: never[]) =>
    (mockKeychain.module.getGenericPassword as (...a: never[]) => unknown)(
      ...args,
    ),
  setGenericPassword: (...args: never[]) =>
    (mockKeychain.module.setGenericPassword as (...a: never[]) => unknown)(
      ...args,
    ),
  resetGenericPassword: (...args: never[]) =>
    (mockKeychain.module.resetGenericPassword as (...a: never[]) => unknown)(
      ...args,
    ),
}));

const catalogs = {
  'anthropic-api': {
    data: [{ id: 'claude-synthetic', display_name: 'Claude Synthetic' }],
    has_more: false,
  },
  'gemini-api': {
    models: [
      {
        name: 'models/gemini-synthetic',
        displayName: 'Gemini Synthetic',
        supportedGenerationMethods: ['generateContent'],
      },
    ],
  },
};
beforeEach(() => mockKeychain.items.clear());

describe.each(
  apiKeyProviders.map(descriptor => [descriptor.id, descriptor] as const),
)('%s connection states', (id, descriptor) => {
  it('verifies the key with the model catalog before storing it', async () => {
    const store = createApiKeyCredentialStore(descriptor);
    const http = syntheticApiHttp({ status: 200, json: catalogs[id] });
    expect(
      await connectApiKey(store, 'synthetic-key-abc', {
        transport: http.transport,
      }),
    ).toEqual({
      status: 'connected',
      modelCount: 1,
    });
    expect(http.requests).toHaveLength(1);
    expect(http.requests[0]!.method).toBe('GET');
    expect(http.requests[0]!.body).toBeUndefined();
    expect(await store.status()).toEqual({ connected: true });
  });

  it.each([
    [401, 'invalid-key'],
    [403, 'permission'],
    [429, 'rate-limited'],
    [503, 'unavailable'],
  ])(
    'keeps a rejected key out of storage on HTTP %i (%s)',
    async (status, kind) => {
      const store = createApiKeyCredentialStore(descriptor);
      const http = syntheticApiHttp({ status, json: {} });
      expect(
        await connectApiKey(store, 'synthetic-key-abc', {
          transport: http.transport,
        }),
      ).toEqual({
        status: 'failed',
        kind,
      });
      expect(await store.status()).toEqual({ connected: false });
    },
  );

  it('reports a network failure and a malformed catalog distinctly', async () => {
    const store = createApiKeyCredentialStore(descriptor);
    expect(
      await connectApiKey(store, 'synthetic-key-abc', {
        transport: syntheticApiHttp('offline').transport,
      }),
    ).toEqual({ status: 'failed', kind: 'network' });
    expect(
      await connectApiKey(store, 'synthetic-key-abc', {
        transport: syntheticApiHttp({ status: 200, json: 'nonsense' })
          .transport,
      }),
    ).toEqual({ status: 'failed', kind: 'malformed' });
  });

  it('re-checks a stored key and disconnects it', async () => {
    const store = createApiKeyCredentialStore(descriptor);
    expect(await checkApiKeyConnection(store)).toEqual({
      status: 'disconnected',
    });
    await store.saveKey('synthetic-key-abc');
    const revoked = syntheticApiHttp({ status: 401, json: {} });
    expect(
      await checkApiKeyConnection(store, { transport: revoked.transport }),
    ).toEqual({
      status: 'failed',
      kind: 'invalid-key',
    });
    expect(await disconnectApiKey(store)).toEqual({ status: 'disconnected' });
    expect(await store.status()).toEqual({ connected: false });
  });
});

it('presents every failure with vendor-neutral copy and success with none', () => {
  // Success changes the card's status word instead of adding a sentence.
  expect(
    apiKeyConnectionError({ status: 'connected', modelCount: 2 }),
  ).toBeNull();
  expect(apiKeyConnectionError({ status: 'disconnected' })).toBeNull();
  for (const kind of [
    'invalid-key',
    'permission',
    'quota',
    'rate-limited',
    'network',
    'unavailable',
    'invalid-request',
    'malformed',
    'cancelled',
    'storage',
  ] as const) {
    const message = apiKeyConnectionError({ status: 'failed', kind });
    expect(message).toBeTruthy();
    expect(message).not.toMatch(/apiKeyProvider\./);
  }
});
