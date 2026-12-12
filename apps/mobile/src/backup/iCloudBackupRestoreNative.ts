import { NativeModules } from 'react-native';
import { ICLOUD_BACKUP_AVAILABILITY } from './iCloudBackupAvailability';
import type { ICloudBackupFailureCode } from './iCloudBackupRun';

/** One backup the account holds, as listed before a restore. */
export interface ICloudBackupRestoreOffer {
  snapshotID: string;
  /** Milliseconds since 1970. */
  createdAt: number;
  /** The name the person gave the iPhone that made the backup. */
  deviceLabel: string;
  schemaVersion: number;
  totalCipherSize: number;
  keyID: string;
  /** Whether the backup key reached this iPhone's Keychain. */
  keyAvailable: boolean;
}

/** A downloaded, checked snapshot waiting for the database import. */
export interface ICloudBackupPreparedRestore {
  token: string;
  directory: string;
  snapshotName: string;
  restoredName: string;
  /** Random key of the downloaded snapshot; never the device database key. */
  key: string;
  schemaVersion: number;
}

export interface ICloudBackupRestoreInstall {
  placedFiles: number;
  unchangedFiles: number;
  /** Device files that differed and were moved aside instead of replaced. */
  movedAsideFiles: number;
  /** Files this version of the app does not know, left out. */
  skippedFiles: number;
  /** Whether anything was kept in the slot of data from before the restore. */
  preserved: boolean;
}

export interface ICloudBackupTransferOptions {
  userInitiated: boolean;
  allowsCellularAccess: boolean;
}

export interface ICloudBackupRestoreNativeModule {
  restoreOffers(options: object): Promise<unknown>;
  hasRestoreKey(keyID: string): Promise<unknown>;
  prepareRestore(snapshotID: string, options: object): Promise<unknown>;
  installRestore(token: string): Promise<unknown>;
  discardRestore(token: string): Promise<unknown>;
  /** Stops a running download; missing from builds before #3343. */
  cancelRestore?(): Promise<unknown>;
  conditions?(): Promise<unknown>;
}

export const restoreNativeModule = () =>
  NativeModules.ICloudBackupModule as
    Partial<ICloudBackupRestoreNativeModule> | undefined;

/** The restore bridge, or undefined in a binary built without it. */
export function availableRestoreNative():
  ICloudBackupRestoreNativeModule | undefined {
  const native = restoreNativeModule();
  return native &&
    typeof native.restoreOffers === 'function' &&
    typeof native.hasRestoreKey === 'function' &&
    typeof native.prepareRestore === 'function' &&
    typeof native.installRestore === 'function' &&
    typeof native.discardRestore === 'function'
    ? (native as ICloudBackupRestoreNativeModule)
    : undefined;
}

/** A restore that stopped, with the code the screens explain. */
export class ICloudBackupRestoreError extends Error {
  constructor(readonly code: ICloudBackupRestoreFailureCode) {
    super(`The iCloud backup restore stopped: ${code}.`);
    this.name = 'ICloudBackupRestoreError';
  }
}

/** Backup failure codes plus the ones only a restore reports.
 * `stoppedPartway`: placing failed and could not be undone, so some restored
 * files stay placed without the database; a retry continues.
 * `cancelled`: the person stopped the download; nothing was placed. */
export type ICloudBackupRestoreFailureCode =
  | ICloudBackupFailureCode
  | 'newerSchema'
  | 'damaged'
  | 'databasePresent'
  | 'stoppedPartway'
  | 'cancelled';

/** Codes native restore code reports on its own: a snapshot written by a
 * newer app (refused before its payload is downloaded), a snapshot that is
 * not intact, and a placement that could not be undone. */
const RESTORE_ONLY_CODES: readonly ICloudBackupRestoreFailureCode[] = [
  'newerSchema',
  'damaged',
  'stoppedPartway',
];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;
const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0;
const HEX_KEY = /^[0-9a-f]{64}$/;

/** A content-free code for any rejection of the restore bridge. */
export function restoreFailureCode(
  error: unknown,
): ICloudBackupRestoreFailureCode {
  if (error instanceof ICloudBackupRestoreError) return error.code;
  const code = isRecord(error) ? error.code : undefined;
  if ((RESTORE_ONLY_CODES as readonly unknown[]).includes(code))
    return code as ICloudBackupRestoreFailureCode;
  return code !== 'available' &&
    (ICLOUD_BACKUP_AVAILABILITY as readonly unknown[]).includes(code)
    ? (code as ICloudBackupFailureCode)
    : 'failed';
}

function readOffer(value: unknown): ICloudBackupRestoreOffer | undefined {
  if (!isRecord(value)) return undefined;
  const { snapshotID, createdAt, deviceLabel, schemaVersion } = value;
  const { totalCipherSize, keyID, keyAvailable } = value;
  if (
    typeof snapshotID !== 'string' ||
    snapshotID.length === 0 ||
    typeof createdAt !== 'number' ||
    !Number.isFinite(createdAt) ||
    typeof deviceLabel !== 'string' ||
    !isCount(schemaVersion) ||
    !isCount(totalCipherSize) ||
    typeof keyID !== 'string' ||
    typeof keyAvailable !== 'boolean'
  )
    return undefined;
  return {
    snapshotID,
    createdAt,
    deviceLabel,
    schemaVersion,
    totalCipherSize,
    keyID,
    keyAvailable,
  };
}

/** Backups newest first. A malformed list is reported as `failed`. */
export async function readRestoreOffers(
  native: ICloudBackupRestoreNativeModule,
  options: ICloudBackupTransferOptions,
): Promise<ICloudBackupRestoreOffer[]> {
  const value = await native.restoreOffers(options);
  if (!Array.isArray(value)) throw new ICloudBackupRestoreError('failed');
  const offers = value.map(readOffer);
  if (offers.some(offer => offer === undefined))
    throw new ICloudBackupRestoreError('failed');
  return (offers as ICloudBackupRestoreOffer[]).sort(
    (a, b) => b.createdAt - a.createdAt,
  );
}

export async function hasRestoreKey(
  native: ICloudBackupRestoreNativeModule,
  keyID: string,
): Promise<boolean> {
  return (await native.hasRestoreKey(keyID).catch(() => false)) === true;
}

/** `maxSchemaVersion` is this app's database schema: native code refuses a
 * newer snapshot with `newerSchema` before downloading its payload. */
export async function prepareRestore(
  native: ICloudBackupRestoreNativeModule,
  snapshotID: string,
  options: ICloudBackupTransferOptions & { maxSchemaVersion: number },
): Promise<ICloudBackupPreparedRestore> {
  const value = await native.prepareRestore(snapshotID, options);
  if (!isRecord(value)) throw new Error('The prepared restore is malformed.');
  const { token, directory, snapshotName, restoredName, key, schemaVersion } =
    value;
  if (
    typeof token !== 'string' ||
    typeof directory !== 'string' ||
    !directory.startsWith('/') ||
    typeof snapshotName !== 'string' ||
    typeof restoredName !== 'string' ||
    snapshotName.includes('/') ||
    restoredName.includes('/') ||
    typeof key !== 'string' ||
    !HEX_KEY.test(key) ||
    !isCount(schemaVersion)
  ) {
    // The download is staged under the token; it is removed either way.
    if (typeof token === 'string')
      await native.discardRestore(token).catch(() => undefined);
    throw new Error('The prepared restore is malformed.');
  }
  return { token, directory, snapshotName, restoredName, key, schemaVersion };
}

export async function installRestore(
  native: ICloudBackupRestoreNativeModule,
  token: string,
): Promise<ICloudBackupRestoreInstall> {
  const value = await native.installRestore(token);
  // The files are already in place; a malformed summary only hides counts.
  const record = isRecord(value) ? value : {};
  const count = (name: string) => (isCount(record[name]) ? record[name] : 0);
  return {
    placedFiles: count('placedFiles'),
    unchangedFiles: count('unchangedFiles'),
    movedAsideFiles: count('movedAsideFiles'),
    skippedFiles: count('skippedFiles'),
    preserved: record.preserved === true,
  };
}
