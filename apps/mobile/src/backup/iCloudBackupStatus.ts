import {
  ICLOUD_BACKUP_AVAILABILITY,
  type ICloudBackupAvailability,
} from './iCloudBackupAvailability';
import type {
  ICloudBackupFailureCode,
  ICloudBackupRunResult,
} from './iCloudBackupRun';

/** Why an automatic backup waits instead of running (design §1-A). */
export const ICLOUD_BACKUP_WAIT_REASONS = [
  'network',
  'waitingWifi',
  'lowPower',
  'lowData',
  'locked',
] as const;
export type ICloudBackupWaitReason =
  (typeof ICLOUD_BACKUP_WAIT_REASONS)[number];

/** Causes of a local notice (design §1-A, 로컬 알림). */
export const ICLOUD_BACKUP_NOTICE_CAUSES = [
  'quotaExceeded',
  'icloudSignedOut',
  'deviceStorage',
  'keyUnavailable',
  'staleChanges',
] as const;
export type ICloudBackupNoticeCause =
  (typeof ICLOUD_BACKUP_NOTICE_CAUSES)[number];

/**
 * Content-free backup status kept in `status.json` (DESIGN.md §6.4). Times are
 * epoch milliseconds. It never holds record names, file names or keys.
 */
export interface ICloudBackupStatus {
  autoBackup: boolean;
  /** When the last snapshot was committed; never set by an unchanged run. */
  lastSuccessAt?: number;
  lastAttemptAt?: number;
  /** The last automatic attempt, for the 30-minute spacing. */
  lastAutoAttemptAt?: number;
  lastResult?: 'committed' | 'unchanged' | 'failed';
  lastErrorCode?: ICloudBackupFailureCode;
  /** Whether the failure came from an automatic run. */
  lastErrorAutomatic?: boolean;
  /** Files the last committed run left out for size. */
  skippedFiles: number;
  /** The engine's size limit when files were left out, for the notice copy. */
  maxFileBytes?: number;
  /** The first time a change was seen that is not backed up yet. */
  pendingSince?: number;
  waiting?: ICloudBackupWaitReason;
  /** The user dismissed the first-backup notice (Q2). */
  introAcknowledged: boolean;
  /** When each notice cause was last posted. */
  notices: Partial<Record<ICloudBackupNoticeCause, number>>;
  lastNoticeAt?: number;
}

export const initialICloudBackupStatus: ICloudBackupStatus = {
  autoBackup: true,
  skippedFiles: 0,
  introAcknowledged: false,
  notices: {},
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const time = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value
    : undefined;

const member = <T extends string>(list: readonly T[], value: unknown) =>
  (list as readonly unknown[]).includes(value) ? (value as T) : undefined;

const defined = <T extends object>(value: T): T =>
  Object.fromEntries(
    Object.entries(value).filter(([, entry]) => entry !== undefined),
  ) as T;

/** Reads a stored status, dropping any field outside the contract. */
export function parseICloudBackupStatus(text: unknown): ICloudBackupStatus {
  let value: unknown;
  try {
    value = typeof text === 'string' ? JSON.parse(text) : undefined;
  } catch {
    value = undefined;
  }
  if (!isRecord(value)) return initialICloudBackupStatus;
  const notices = isRecord(value.notices) ? value.notices : {};
  const errorCode = member(ICLOUD_BACKUP_AVAILABILITY, value.lastErrorCode);
  return defined({
    autoBackup: value.autoBackup !== false,
    lastSuccessAt: time(value.lastSuccessAt),
    lastAttemptAt: time(value.lastAttemptAt),
    lastAutoAttemptAt: time(value.lastAutoAttemptAt),
    lastResult: member(
      ['committed', 'unchanged', 'failed'] as const,
      value.lastResult,
    ),
    lastErrorCode: errorCode === 'available' ? undefined : errorCode,
    lastErrorAutomatic:
      typeof value.lastErrorAutomatic === 'boolean'
        ? value.lastErrorAutomatic
        : undefined,
    skippedFiles:
      typeof value.skippedFiles === 'number' &&
      Number.isInteger(value.skippedFiles) &&
      value.skippedFiles > 0
        ? value.skippedFiles
        : 0,
    maxFileBytes:
      typeof value.maxFileBytes === 'number' &&
      Number.isInteger(value.maxFileBytes) &&
      value.maxFileBytes > 0
        ? value.maxFileBytes
        : undefined,
    pendingSince: time(value.pendingSince),
    waiting: member(ICLOUD_BACKUP_WAIT_REASONS, value.waiting),
    introAcknowledged: value.introAcknowledged === true,
    notices: defined(
      Object.fromEntries(
        ICLOUD_BACKUP_NOTICE_CAUSES.map(cause => [cause, time(notices[cause])]),
      ),
    ),
    lastNoticeAt: time(value.lastNoticeAt),
  });
}

export function serializeICloudBackupStatus(
  status: ICloudBackupStatus,
): string {
  return JSON.stringify(defined({ ...status }));
}

/** Records a finished run. A commit restarts the notice cycle (Q6). */
export function recordICloudBackupRun(
  status: ICloudBackupStatus,
  result: ICloudBackupRunResult,
  run: { automatic: boolean; now: number },
): ICloudBackupStatus {
  const attempted = {
    ...status,
    lastAttemptAt: run.now,
    ...(run.automatic && { lastAutoAttemptAt: run.now }),
    lastResult: result.status,
    waiting: undefined,
  };
  if (result.status === 'failed')
    return defined({
      ...attempted,
      lastErrorCode: result.code,
      lastErrorAutomatic: run.automatic,
    });
  return defined({
    ...attempted,
    lastErrorCode: undefined,
    lastErrorAutomatic: undefined,
    pendingSince: undefined,
    notices: {},
    lastNoticeAt: undefined,
    ...(result.status === 'committed' && {
      lastSuccessAt: run.now,
      skippedFiles: result.skippedFiles,
      maxFileBytes: result.skippedFiles > 0 ? result.maxFileBytes : undefined,
      introAcknowledged: true,
    }),
  });
}

/** Records unbacked changes, keeping the first time they were seen. */
export function recordICloudBackupPending(
  status: ICloudBackupStatus,
  pending: boolean,
  now: number,
): ICloudBackupStatus {
  if (!pending) return defined({ ...status, pendingSince: undefined });
  return { ...status, pendingSince: status.pendingSince ?? now };
}

/**
 * Applies the account state read on foreground. Signing back in clears the
 * signed-out error; a new sign-out or account change is recorded so the screen
 * and notices show it before the next run.
 */
export function recordICloudBackupAccountState(
  status: ICloudBackupStatus,
  state: ICloudBackupAvailability,
): ICloudBackupStatus {
  if (state === 'available')
    return status.lastErrorCode === 'icloudSignedOut' ||
      status.lastErrorCode === 'icloudRestricted'
      ? defined({ ...status, lastErrorCode: undefined })
      : status;
  if (
    state === 'icloudSignedOut' ||
    state === 'icloudRestricted' ||
    state === 'accountChanged'
  )
    return status.lastErrorCode === state
      ? status
      : { ...status, lastErrorCode: state, lastErrorAutomatic: true };
  return status;
}
