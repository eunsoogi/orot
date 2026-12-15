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
