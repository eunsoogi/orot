import {
  ACCESSIBLE,
  resetGenericPassword,
  setGenericPassword,
} from '../storage/deviceKeychain';

/** An accepted shared snapshot is authoritative. If it cannot be persisted,
 * discard its predecessor instead of reoffering a removed row after restart.
 * This device-only item holds catalog rows, never credentials or grants. */
export async function writeVoiceCatalogCache(
  service: string,
  cacheAccount: string,
  body: string | undefined,
  retirePrior: boolean,
) {
  try {
    if (
      body !== undefined &&
      (await setGenericPassword(cacheAccount, body, {
        service,
        accessible: ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
      }))
    )
      return true;
  } catch {
    // A catalog storage error never changes credentials or current consent.
  }
  return (
    retirePrior && (await resetGenericPassword({ service }).catch(() => false))
  );
}
