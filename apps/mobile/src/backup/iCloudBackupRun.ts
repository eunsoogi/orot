import { duringLocalActivity } from '../localDataClear/localDataClearActivity';
import { open } from '../storage/officialDatabaseClient';
import {
  optionalICloudBackupModule,
  type ICloudBackupRunNativeModule,
} from './iCloudBackupNativeModule';
import type { SqlDatabase } from '@orot/storage';
import type { ExclusiveDatabaseSection } from '../storage/exclusiveDatabaseSection';
import { suspendScreenReads } from '../storage/committedScreenRead';
import {
  ICLOUD_BACKUP_AVAILABILITY,
  type ICloudBackupAvailability,
} from './iCloudBackupAvailability';
import {
  exportDatabaseSnapshot,
  verifyDatabaseSnapshot,
  type ICloudBackupSnapshotTarget,
} from './iCloudBackupDatabaseExport';

export interface ICloudBackupRunOptions {
  /** A backup the user started; it may use cellular data once they agreed. */
  userInitiated: boolean;
  allowsCellularAccess: boolean;
  /** Continue after the user chose to back up to a different Apple Account. */
  adoptAccount?: boolean;
}

export type ICloudBackupFailureCode = Exclude<
  ICloudBackupAvailability,
  'available'
>;

export type ICloudBackupRunResult =
  | { status: 'unchanged' }
  | {
      status: 'committed';
      uploadedFiles: number;
      reusedFiles: number;
      /** Files too large for one CloudKit save, left out of the snapshot. */
      skippedFiles: number;
      /** The engine's size limit that decides which files are left out. */
      maxFileBytes: number;
      cleanup: 'done' | 'partial' | 'failed';
    }
  | { status: 'failed'; code: ICloudBackupFailureCode };

export interface ICloudBackupRunDependencies {
  native: ICloudBackupRunNativeModule | undefined;
  /** Exclusive use of the app's open encrypted database connection. */
  database: () => Promise<ExclusiveDatabaseSection>;
  openSnapshot: (target: ICloudBackupSnapshotTarget) => SqlDatabase;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

function failureCode(error: unknown): ICloudBackupFailureCode {
  const code = isRecord(error) ? error.code : undefined;
  return code !== 'available' &&
    (ICLOUD_BACKUP_AVAILABILITY as readonly unknown[]).includes(code)
    ? (code as ICloudBackupFailureCode)
    : 'failed';
}

function readTarget(
  value: Record<string, unknown>,
): ICloudBackupSnapshotTarget & { token: string } {
  const { token, directory, name, key } = value;
  if (
    typeof token !== 'string' ||
    typeof directory !== 'string' ||
    typeof name !== 'string' ||
    typeof key !== 'string'
  )
    throw new Error('The native backup target is malformed.');
  return { token, directory, name, key };
}

function readCommitted(value: unknown): ICloudBackupRunResult {
  if (
    isRecord(value) &&
    value.status === 'committed' &&
    typeof value.uploadedFiles === 'number' &&
    typeof value.reusedFiles === 'number' &&
    typeof value.skippedFiles === 'number' &&
    typeof value.maxFileBytes === 'number' &&
    (value.cleanup === 'done' ||
      value.cleanup === 'partial' ||
      value.cleanup === 'failed')
  )
    return {
      status: 'committed',
      uploadedFiles: value.uploadedFiles,
      reusedFiles: value.reusedFiles,
      skippedFiles: value.skippedFiles,
      maxFileBytes: value.maxFileBytes,
      cleanup: value.cleanup,
    };
  return { status: 'failed', code: 'failed' };
}

async function backUp(
  options: ICloudBackupRunOptions,
  dependencies: ICloudBackupRunDependencies,
): Promise<ICloudBackupRunResult> {
  const native = dependencies.native;
  if (!native) return { status: 'failed', code: 'unavailableInBuild' };
  const prepared = await native.prepareBackup(options);
  if (isRecord(prepared) && prepared.status === 'unchanged')
    return { status: 'unchanged' };
  if (!isRecord(prepared) || prepared.status !== 'ready')
    return { status: 'failed', code: 'failed' };
  const target = readTarget(prepared);
  let schemaVersion: number;
  try {
    // The export runs with the screen reader closed, as before #4065.
    schemaVersion = await suspendScreenReads(async () =>
      exportDatabaseSnapshot(await dependencies.database(), target),
    );
    await verifyDatabaseSnapshot(
      dependencies.openSnapshot(target),
      schemaVersion,
    );
  } catch (error) {
    // The staged copy is removed; no upload starts from an unverified copy.
    await native.discardBackup(target.token).catch(() => undefined);
    throw error;
  }
  return readCommitted(
    await native.runBackup(target.token, schemaVersion, options),
  );
}

let inFlight: Promise<ICloudBackupRunResult> | null = null;

/**
 * Backs up the app's data to the user's iCloud once: native code skips the
 * run when nothing changed, this exports and verifies the database snapshot,
 * and native code uploads changed files and commits the snapshot. Calls made
 * while a run is active share that run. Never rejects; failures resolve with a
 * content-free code.
 */
export function runICloudBackup(
  options: ICloudBackupRunOptions,
  dependencies: ICloudBackupRunDependencies = defaultDependencies(),
): Promise<ICloudBackupRunResult> {
  inFlight ??= duringLocalActivity('backup', () =>
    backUp(options, dependencies),
  )
    .catch((error: unknown): ICloudBackupRunResult => ({
      status: 'failed',
      code: failureCode(error),
    }))
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}

function defaultDependencies(): ICloudBackupRunDependencies {
  return {
    native: optionalICloudBackupModule(),
    // The connection facade exposes execute and transaction only, never the
    // device database key, close or delete. Without its exclusive section the
    // export is refused rather than run beside other writers.
    database: async () => {
      const [{ openLocalAgentMemoryDatabase }, { exclusiveDatabaseSection }] =
        await Promise.all([
          import('../storage/secureDatabase'),
          import('../storage/exclusiveDatabaseSection'),
        ]);
      const section = exclusiveDatabaseSection(
        await openLocalAgentMemoryDatabase(),
      );
      if (!section) throw new Error('The database cannot be used exclusively.');
      return section;
    },
    openSnapshot: target =>
      open({
        name: target.name,
        location: target.directory,
        encryptionKey: target.key,
        readOnly: true,
        failOnCreate: true,
      }),
  };
}
