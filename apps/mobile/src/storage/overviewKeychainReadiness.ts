/** The pinned iOS Keychain bridge rejects with the decimal Security OSStatus.
 * Only errSecInteractionNotAllowed suggests a later protected-data wake;
 * missing items, corrupt data and arbitrary rejections never arm it. */
export function isOverviewKeychainTemporarilyLocked(error: unknown): boolean {
  return (
    error !== null &&
    typeof error === 'object' &&
    'code' in error &&
    error.code === '-25308'
  );
}

export function validOverviewDatabaseKey(key: string | null): string | null {
  return key !== null && /^[0-9a-f]{64}$/i.test(key) ? key : null;
}

export type ObserveOverviewProtectionRefusal = (
  ownerCurrent: () => boolean,
) => void;
