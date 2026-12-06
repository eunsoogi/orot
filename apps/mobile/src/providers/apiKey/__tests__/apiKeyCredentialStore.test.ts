import { apiKeyProviders } from '../apiKeyProviderRegistry';
import { createApiKeyCredentialStore } from '../apiKeyCredentialStore';
import { syntheticKeychain } from '../testSupport/syntheticApiHttp';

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

const [anthropic, gemini] = apiKeyProviders;
beforeEach(() => mockKeychain.items.clear());

describe('per-vendor API key storage', () => {
  it('keeps each vendor in its own device-only Keychain item', async () => {
    const claude = createApiKeyCredentialStore(anthropic!);
    const google = createApiKeyCredentialStore(gemini!);
    await claude.saveKey('  synthetic-claude-key  ');
    expect(await claude.status()).toEqual({ connected: true });
    expect(await google.status()).toEqual({ connected: false });
    const item = mockKeychain.items.get('com.orot.mobile.api-key.anthropic.v1');
    expect(item?.accessible).toBe('device-only');
    expect(JSON.parse(item!.password)).toEqual({
      apiKey: 'synthetic-claude-key',
      credentialEpoch: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
    expect(mockKeychain.items.has('com.orot.mobile.api-key.gemini.v1')).toBe(
      false,
    );
  });

  it('rejects malformed keys without writing', async () => {
    const store = createApiKeyCredentialStore(anthropic!);
    await expect(store.saveKey('has space')).rejects.toThrow(
      'Invalid API credential',
    );
    await expect(store.saveKey('')).rejects.toThrow();
    await expect(store.saveKey('x'.repeat(4097))).rejects.toThrow();
    expect(mockKeychain.items.size).toBe(0);
  });

  it('issues a new consent epoch on replacement and refuses stale epochs', async () => {
    const store = createApiKeyCredentialStore(gemini!);
    await store.saveKey('synthetic-gemini-one');
    const first = await store.consentCredential();
    expect(first?.isCurrent()).toBe(true);
    expect(await store.requestKey(first!.epoch)).toBe('synthetic-gemini-one');
    const changed = jest.fn();
    first!.subscribe(changed);
    await store.saveKey('synthetic-gemini-two');
    expect(changed).toHaveBeenCalled();
    expect(first!.isCurrent()).toBe(false);
    const second = await store.consentCredential();
    expect(second!.epoch).not.toBe(first!.epoch);
    expect(await store.requestKey(first!.epoch)).toBeNull();
    expect(await store.requestKey(second!.epoch)).toBe('synthetic-gemini-two');
  });

  it('disconnect removes the key and every consent identity', async () => {
    const store = createApiKeyCredentialStore(anthropic!);
    await store.saveKey('synthetic-claude-key');
    const credential = await store.consentCredential();
    await store.removeKey();
    expect(credential!.isCurrent()).toBe(false);
    expect(await store.status()).toEqual({ connected: false });
    expect(await store.consentCredential()).toBeNull();
    expect(await store.requestKey()).toBeNull();
  });

  it('treats a corrupted item as unreadable rather than connected', async () => {
    mockKeychain.items.set('com.orot.mobile.api-key.anthropic.v1', {
      account: 'api-key-credential',
      password: '{"apiKey":"k"}',
    });
    const store = createApiKeyCredentialStore(anthropic!);
    await expect(store.status()).rejects.toThrow('API credential unavailable');
    expect(await store.consentCredential()).toBeNull();
  });
});
