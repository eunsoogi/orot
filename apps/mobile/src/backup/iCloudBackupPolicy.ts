import type {
  ICloudBackupNoticeCause,
  ICloudBackupStatus,
  ICloudBackupWaitReason,
} from './iCloudBackupStatus';

const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;

/** Automatic runs started on leaving the app are at least this far apart. */
export const AUTOMATIC_BACKUP_SPACING = 30 * minute;
/** Unbacked changes older than this need attention (Q6). */
export const STALE_CHANGES_AFTER = 72 * hour;
/** A notice cause repeats at most this often (Q6). */
export const NOTICE_REPEAT = 7 * day;

/** Device conditions read by the native module. */
export interface ICloudBackupConditions {
  network: 'none' | 'cellular' | 'wifi';
  /** Low Data Mode. */
  constrained: boolean;
  lowPower: boolean;
  unlocked: boolean;
}

export type AutomaticBackupTrigger = 'leave' | 'foreground' | 'daily';

export type AutomaticBackupDecision =
  { run: true } | { run: false; wait?: ICloudBackupWaitReason };

/**
 * Whether an automatic backup should start now (DESIGN.md §6.2). Automatic
 * runs use Wi-Fi only and wait for Low Power Mode, Low Data Mode and the lock.
 * An account change stops them until the user chooses (Q2-3).
 */
export function decideAutomaticBackup(input: {
  status: ICloudBackupStatus;
  pending: boolean;
  conditions: ICloudBackupConditions;
  trigger: AutomaticBackupTrigger;
  now: number;
}): AutomaticBackupDecision {
  const { status, conditions } = input;
  if (!status.autoBackup || status.lastErrorCode === 'accountChanged')
    return { run: false };
  if (!input.pending) return { run: false };
  if (
    input.trigger === 'leave' &&
    status.lastAutoAttemptAt !== undefined &&
    input.now - status.lastAutoAttemptAt < AUTOMATIC_BACKUP_SPACING
  )
    return { run: false };
  if (!conditions.unlocked) return { run: false, wait: 'locked' };
  if (conditions.network === 'none') return { run: false, wait: 'network' };
  if (conditions.network === 'cellular')
    return { run: false, wait: 'waitingWifi' };
  if (conditions.constrained) return { run: false, wait: 'lowData' };
  if (conditions.lowPower) return { run: false, wait: 'lowPower' };
  return { run: true };
}

const IMMEDIATE_CAUSES = [
  'quotaExceeded',
  'icloudSignedOut',
  'deviceStorage',
  'keyUnavailable',
] as const;

/** Whole days since the first unbacked change, rounded up (§1-A). */
export function staleChangeDays(
  status: ICloudBackupStatus,
  now: number,
): number | undefined {
  if (!status.autoBackup || status.pendingSince === undefined) return;
  const age = now - status.pendingSince;
  return age >= STALE_CHANGES_AFTER ? Math.ceil(age / day) : undefined;
}

function immediateCause(status: ICloudBackupStatus) {
  const code = status.lastErrorCode;
  return (IMMEDIATE_CAUSES as readonly unknown[]).includes(code)
    ? (code as (typeof IMMEDIATE_CAUSES)[number])
    : undefined;
}

/**
 * Whether the Settings row shows 'needs attention' (design §4). Causes the
 * user can fix show at once; others only once changes are 72 hours old.
 */
export function backupNeedsAttention(
  status: ICloudBackupStatus,
  now: number,
): boolean {
  switch (status.lastErrorCode) {
    case 'unavailableInBuild':
      return false;
    case 'quotaExceeded':
    case 'deviceStorage':
    case 'keyUnavailable':
    case 'accountChanged':
    case 'icloudRestricted':
      return true;
    case 'icloudSignedOut':
      if (status.autoBackup) return true;
      break;
    default:
      break;
  }
  return staleChangeDays(status, now) !== undefined;
}

/**
 * The notice to post now, if any (design §1-A 로컬 알림). Nothing is sent
 * while automatic backup is off. Each cause repeats every 7 days, at most one
 * notice goes out a day, and a cause the user can fix comes first.
 */
export function pickBackupNotice(
  status: ICloudBackupStatus,
  now: number,
): ICloudBackupNoticeCause | undefined {
  if (!status.autoBackup) return;
  if (status.lastNoticeAt !== undefined && now - status.lastNoticeAt < day)
    return;
  const due = (cause: ICloudBackupNoticeCause) => {
    const sent = status.notices[cause];
    return sent === undefined || now - sent >= NOTICE_REPEAT;
  };
  const immediate = immediateCause(status);
  if (immediate && due(immediate)) return immediate;
  if (staleChangeDays(status, now) !== undefined && due('staleChanges'))
    return 'staleChanges';
  return undefined;
}

export function recordBackupNotice(
  status: ICloudBackupStatus,
  cause: ICloudBackupNoticeCause,
  now: number,
): ICloudBackupStatus {
  return {
    ...status,
    notices: { ...status.notices, [cause]: now },
    lastNoticeAt: now,
  };
}
