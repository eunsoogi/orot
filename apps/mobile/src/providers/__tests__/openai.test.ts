jest.mock('../../storage/deviceKeychain', () => {
  let password: string | null = null;
  return {
    ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'device' },
    getGenericPassword: jest.fn(async () => (password ? { password } : false)),
    setGenericPassword: jest.fn(async (_name: string, value: string) => {
      password = value;
      return { service: 'synthetic' };
    }),
  };
});

const baseAccount = {
  issuedClientID: 'oaiapp_synthetic_account_1',
  requiresSignIn: false,
  hasDirectPlanAccess: true,
};

function loadOpenAIProvider(nativeProviderModule: Record<string, unknown>) {
  jest.resetModules();
  const reactNative = require('react-native') as typeof import('react-native');
  Object.assign(reactNative.NativeModules, {
    OpenAIProviderModule: nativeProviderModule,
  });
  return require('../openai') as typeof import('../openai');
}

function makeNativeProviderModule(overrides: Record<string, unknown> = {}) {
  return {
    addListener: jest.fn(),
    removeListeners: jest.fn(),
    listAccounts: jest.fn(async () => [baseAccount]),
    signIn: jest.fn(async () => baseAccount),
    cancelSignIn: jest.fn(),
    signOut: jest.fn(async () => 'revoked'),
    listModels: jest.fn(async () => []),
    startResponse: jest.fn(),
    cancelResponse: jest.fn(),
    ...overrides,
  };
}

describe('OpenAI native account bridge', () => {
  it('accepts only the credential-free account summary fields', async () => {
    const native = makeNativeProviderModule();
    const openai = loadOpenAIProvider(native);

    await expect(openai.listOpenAIAccounts()).resolves.toEqual([baseAccount]);
    expect(native.listAccounts).toHaveBeenCalledTimes(1);
  });

  it('rejects native account summaries that include credentials', async () => {
    const native = makeNativeProviderModule({
      listAccounts: jest.fn(async () => [
        { ...baseAccount, accessToken: 'must-not-cross-the-bridge' },
      ]),
    });
    const openai = loadOpenAIProvider(native);

    await expect(openai.listOpenAIAccounts()).rejects.toMatchObject({
      code: 'INVALID_CHATGPT_ACCOUNT_SUMMARY',
    });
  });

  it('loads only the exact account with no inventory or model catalog call', async () => {
    const loadAccountSummary = jest.fn(async () => baseAccount);
    const native = makeNativeProviderModule({ loadAccountSummary });
    const openai = loadOpenAIProvider(native);
    await expect(
      openai.loadOpenAIAccountSummary(baseAccount.issuedClientID),
    ).resolves.toEqual(baseAccount);
    expect(loadAccountSummary).toHaveBeenCalledWith(baseAccount.issuedClientID);
    expect(native.listAccounts).not.toHaveBeenCalled();
    expect(native.listModels).not.toHaveBeenCalled();
  });

  it('rejects a returned account mismatch without falling back', async () => {
    const native = makeNativeProviderModule({
      loadAccountSummary: async () => baseAccount,
    });
    const openai = loadOpenAIProvider(native);
    await expect(
      openai.loadOpenAIAccountSummary('other-fixture-account'),
    ).rejects.toMatchObject({
      code: 'INVALID_CHATGPT_ACCOUNT_SUMMARY',
    });
    expect(native.listAccounts).not.toHaveBeenCalled();
  });

  it('preserves the strict compatibility read when the native capability is absent', async () => {
    const native = makeNativeProviderModule();
    const openai = loadOpenAIProvider(native);
    await expect(
      openai.loadOpenAIAccountSummary(baseAccount.issuedClientID),
    ).resolves.toEqual(baseAccount);
    expect(native.listAccounts).toHaveBeenCalledTimes(1);
  });

  it('returns only a validated summary and supports cancellation/sign-out', async () => {
    const native = makeNativeProviderModule();
    const openai = loadOpenAIProvider(native);

    await expect(openai.signInToOpenAI()).resolves.toEqual(baseAccount);
    expect(native.signIn).toHaveBeenCalledWith(null);
    openai.cancelOpenAISignIn();
    expect(native.cancelSignIn).toHaveBeenCalledTimes(1);
    await expect(
      openai.signOutFromOpenAI(baseAccount.issuedClientID),
    ).resolves.toBe('revoked');
  });
});
