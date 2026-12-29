import {
  ACCESSIBLE,
  getGenericPassword,
  resetGenericPassword,
  setGenericPassword,
} from 'react-native-keychain';

// The device-only initialization marker and independently protected key are
// consumed by native startup on the same application-owned database path.
const KEYCHAIN_SERVICE = 'com.orot.mobile.database-encryption-key.v1';
const KEYCHAIN_ACCOUNT = 'database';
const INITIALIZATION_SERVICE = 'com.orot.mobile.database-initialization.v1';
const INITIALIZATION_ACCOUNT = 'state';

export const keyStore = {
  async getSecret() {
    const credentials = await getGenericPassword({ service: KEYCHAIN_SERVICE });
    return credentials === false ? null : credentials.password;
  },
  async setSecret(secret: string) {
    const result = await setGenericPassword(KEYCHAIN_ACCOUNT, secret, {
      service: KEYCHAIN_SERVICE,
      accessible: ACCESSIBLE.WHEN_UNLOCKED,
    });
    if (result === false) {
      throw new Error('The database key could not be saved to Keychain.');
    }
  },
  async getDatabaseInitializationState() {
    const state = await getGenericPassword({ service: INITIALIZATION_SERVICE });
    if (state === false) return null;
    if (state.username !== INITIALIZATION_ACCOUNT) {
      throw new Error('The database initialization state is invalid.');
    }
    if (state.password !== 'pending' && state.password !== 'ready') {
      throw new Error('The database initialization state is invalid.');
    }
    return state.password;
  },
  async setDatabaseInitializationState(state: 'pending' | 'ready') {
    // Device-only state prevents a restored key from inheriting permission to create a missing database.
    const result = await setGenericPassword(INITIALIZATION_ACCOUNT, state, {
      service: INITIALIZATION_SERVICE,
      accessible: ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    });
    if (result === false) {
      throw new Error('The database initialization state could not be saved.');
    }
  },
  /** Only to put back the absence of the marker after a refused fresh start. */
  async clearDatabaseInitializationState() {
    await resetGenericPassword({ service: INITIALIZATION_SERVICE });
  },
};

export function fillSecureRandomBytes(target: Uint8Array): void {
  const source = (
    globalThis as unknown as {
      crypto?: { getRandomValues?: <T extends ArrayBufferView>(value: T) => T };
    }
  ).crypto;
  if (!source || typeof source.getRandomValues !== 'function') {
    throw new Error('A secure random source is unavailable.');
  }
  source.getRandomValues(target);
}
