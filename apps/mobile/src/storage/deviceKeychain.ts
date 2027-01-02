import { requireNativeModule } from '../native/requireNativeModule';

/** Local, non-synchronizing generic passwords. These values name the existing
 * accessibility policies so caller-owned saved data keeps its protection. */
export const ACCESSIBLE = {
  WHEN_UNLOCKED: 'AccessibleWhenUnlocked',
  AFTER_FIRST_UNLOCK: 'AccessibleAfterFirstUnlock',
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'AccessibleWhenUnlockedThisDeviceOnly',
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY:
    'AccessibleAfterFirstUnlockThisDeviceOnly',
} as const;

type Accessibility = (typeof ACCESSIBLE)[keyof typeof ACCESSIBLE];

type Scope = {
  readonly service: string;
  readonly accessGroup?: string;
};

type ReadOptions = Scope & {
  readonly authenticationPrompt?: { readonly title: string };
};

type WriteOptions = Scope & { readonly accessible?: Accessibility };

type StoredCredential = {
  readonly service: string;
  readonly username: string;
  readonly password: string;
  readonly storage: 'keychain';
};

type SavedCredential = Pick<StoredCredential, 'service' | 'storage'>;

interface DeviceKeychainNative {
  getGenericPassword(options: ReadOptions): Promise<false | StoredCredential>;
  setGenericPassword(
    account: string,
    password: string,
    options: WriteOptions,
  ): Promise<false | SavedCredential>;
  resetGenericPassword(options: Scope): Promise<boolean>;
  hasGenericPassword(options: Scope): Promise<boolean>;
}

const native = () =>
  requireNativeModule<DeviceKeychainNative>('OrotDeviceKeychain');

/** The native query returns the existing item without rewriting it. The caller
 * continues to own its record format, identity and mutation/consent receipts. */
export async function getGenericPassword(options: ReadOptions) {
  return native().getGenericPassword(options);
}

export async function setGenericPassword(
  account: string,
  password: string,
  options: WriteOptions,
) {
  return native().setGenericPassword(account, password, options);
}

export async function resetGenericPassword(options: Scope) {
  return native().resetGenericPassword(options);
}

/** Existence is not permission to read protected contents. The native lookup
 * never displays an authentication prompt. */
export async function hasGenericPassword(options: Scope) {
  return native().hasGenericPassword(options);
}
