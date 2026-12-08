import { NativeModules } from 'react-native';

/**
 * Content-free availability of the app-owned iCloud backup, as reported by the
 * native `ICloudBackupModule`. `unavailableInBuild` means the app was signed
 * without the opt-in iCloud backup entitlement; the remaining failures come
 * from the user's iCloud account or CloudKit. Account codes match the status
 * codes of the backup settings copy.
 */
export const ICLOUD_BACKUP_AVAILABILITY = [
  'available',
  'unavailableInBuild',
  'icloudSignedOut',
  'icloudRestricted',
  'icloudTemporarilyUnavailable',
  'couldNotDetermine',
  'quotaExceeded',
  'network',
  'retryLater',
  'zoneMissing',
  'limitExceeded',
  'keyUnavailable',
  'deviceStorage',
  'accountChanged',
  'failed',
] as const;

export type ICloudBackupAvailability =
  (typeof ICLOUD_BACKUP_AVAILABILITY)[number];

interface ICloudBackupNativeModule {
  availability(): Promise<unknown>;
}

function nativeAvailability(): Promise<unknown> {
  const module = NativeModules.ICloudBackupModule as
    ICloudBackupNativeModule | undefined;
  // An app binary without the module cannot back up; report it like a build
  // without the entitlement instead of failing the settings screen.
  if (!module) return Promise.resolve('unavailableInBuild');
  return module.availability();
}

/**
 * Reads the availability and rejects values outside the native contract, so a
 * mismatched native build is reported as `failed` instead of being trusted.
 */
export async function readICloudBackupAvailability(
  read: () => Promise<unknown> = nativeAvailability,
): Promise<ICloudBackupAvailability> {
  let value: unknown;
  try {
    value = await read();
  } catch {
    return 'failed';
  }
  return (ICLOUD_BACKUP_AVAILABILITY as readonly unknown[]).includes(value)
    ? (value as ICloudBackupAvailability)
    : 'failed';
}
