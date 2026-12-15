/** Match the synthetic accessibility and storage constants expected by the
 * caller. No secret store is read and no service state is shared. */
export function keychainMock(
  accessible = 'synthetic-unlocked',
  withStorageType = true,
) {
  return {
    ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: accessible },
    ...(withStorageType && {
      STORAGE_TYPE: { AES_GCM_NO_AUTH: 'KeystoreAESGCM_NoAuth' },
    }),
    getGenericPassword: jest.fn(),
  };
}

export function writableKeychainMock(
  accessible = 'device-only',
  withStorageType = false,
) {
  return {
    ...keychainMock(accessible, withStorageType),
    setGenericPassword: jest.fn(),
  };
}

/** Existing-database tests require both initialization and synthetic key
 * records. Never consult the actual keychain during the opening sequence. */
export function readyDatabaseKeychainMock() {
  const mock = writableKeychainMock('this-device', true);
  mock.getGenericPassword.mockImplementation(
    async ({ service }: { service: string }) =>
      service.includes('initialization')
        ? { username: 'state', password: 'ready' }
        : { username: 'database', password: 'a'.repeat(64) },
  );
  mock.setGenericPassword.mockResolvedValue(true);
  return {
    ...mock,
    ACCESSIBLE: { ...mock.ACCESSIBLE, WHEN_UNLOCKED: 'unlocked' },
  };
}

/** A missing account and a successful synthetic write are separate states. */
export function emptyWritableKeychainMock() {
  const mock = writableKeychainMock('stub');
  mock.getGenericPassword.mockResolvedValue(false);
  mock.setGenericPassword.mockResolvedValue(true);
  return mock;
}

export function resettableKeychainMock(
  accessible = 'WhenUnlockedThisDeviceOnly',
  withStorageType = true,
) {
  return {
    ...writableKeychainMock(accessible, withStorageType),
    resetGenericPassword: jest.fn(),
  };
}

export function removableKeychainMock() {
  return { ...keychainMock(), resetGenericPassword: jest.fn(async () => true) };
}

/** In-memory replacement for the Keychain module, keyed by service. */
export function syntheticKeychain() {
  const items = new Map<
    string,
    { account: string; password: string; accessible?: string }
  >();
  return {
    items,
    module: {
      ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'device-only' },
      getGenericPassword: jest.fn(async ({ service }: { service: string }) => {
        const item = items.get(service);
        return item
          ? { username: item.account, password: item.password }
          : false;
      }),
      setGenericPassword: jest.fn(
        async (
          account: string,
          password: string,
          options: { service: string; accessible?: string },
        ) => {
          items.set(options.service, {
            account,
            password,
            accessible: options.accessible,
          });
          return { service: options.service, storage: 'synthetic' };
        },
      ),
      resetGenericPassword: jest.fn(
        async ({ service }: { service: string }) => {
          items.delete(service);
          return true;
        },
      ),
    },
  };
}

// Simulate older clients without a device-only accessibility constant.
export function missingAccessibilityKeychainMock() {
  return { ...writableKeychainMock(), ACCESSIBLE: {} };
}
