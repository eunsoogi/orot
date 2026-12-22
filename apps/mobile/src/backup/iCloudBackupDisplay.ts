import { formatDate, formatTime, t } from '../i18n';
import { staleChangeDays } from './iCloudBackupPolicy';
import type { ICloudBackupFailureCode } from './iCloudBackupRun';
import type { ICloudBackupStatus } from './iCloudBackupStatus';
import {
  describeICloudBackupFailure,
  formatBackupSize,
  type ICloudBackupAction,
  type ICloudBackupStatusCopy,
} from './iCloudBackupStatusCopy';

export type ICloudBackupTone = 'neutral' | 'success' | 'warning' | 'disabled';

export interface ICloudBackupDisplay extends ICloudBackupStatusCopy {
  tone: ICloudBackupTone;
  running: boolean;
  /** Shown under the state while the last commit left files out. */
  skippedLarge?: { title: string; body: string };
}

export interface ICloudBackupDisplayInput {
  /** Undefined until the status file was read. */
  status: ICloudBackupStatus | undefined;
  /** The build cannot back up at all; decided before any account check. */
  unavailableInBuild: boolean;
  running: boolean;
  /** Changes exist that the last snapshot does not hold. */
  pending: boolean;
  now: number;
}

const startOfDay = (value: number) => {
  const date = new Date(value);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
};

/** `오늘 14:02` · `어제 21:30` · `12월 3일 09:15` · `2025년 12월 3일 09:15`. */
export function formatBackupTime(at: number, now: number): string {
  const date = new Date(at);
  const time = formatTime(date);
  const days = Math.round((startOfDay(now) - startOfDay(at)) / 86_400_000);
  if (days === 0) return t('backup.time.today', { time });
  if (days === 1) return t('backup.time.yesterday', { time });
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  return t('backup.time.date', {
    date: formatDate(
      date,
      sameYear
        ? { month: 'long', day: 'numeric' }
        : { year: 'numeric', month: 'long', day: 'numeric' },
    ),
    time,
  });
}

const view = (
  title: string,
  body: string | undefined,
  actions: ICloudBackupAction[],
  tone: ICloudBackupTone,
  extra: Partial<ICloudBackupDisplay> = {},
): ICloudBackupDisplay => ({
  title,
  ...(body !== undefined && { body }),
  actions,
  waiting: false,
  tone,
  running: false,
  ...extra,
});

/** The status card of '설정 > 백업과 복구' (design §1-A, §4). */
export function describeICloudBackupDisplay(
  input: ICloudBackupDisplayInput,
): ICloudBackupDisplay {
  if (input.unavailableInBuild)
    return view(
      t('backup.state.unavailableInBuild.title'),
      t('backup.state.unavailableInBuild.body'),
      [],
      'disabled',
    );
  const { status, now } = input;
  if (!status)
    return view(t('backup.state.checking.title'), undefined, [], 'neutral');
  const last =
    status.lastSuccessAt === undefined
      ? undefined
      : t('backup.lastSuccess', {
          time: formatBackupTime(status.lastSuccessAt, now),
        });
  const display = describeState(input, status, last);
  const skipped = status.skippedFiles;
  return skipped > 0 && last !== undefined
    ? {
        ...display,
        skippedLarge: {
          title: t('backup.state.skippedLarge.title', { count: skipped }),
          // The limit comes from the engine with the result that left the
          // files out; without it the body still says restores miss them.
          body:
            status.maxFileBytes === undefined
              ? t('backup.state.skippedLarge.bodyNoLimit')
              : t('backup.state.skippedLarge.body', {
                  limit: formatBackupSize(status.maxFileBytes),
                }),
        },
      }
    : display;
}

function describeState(
  input: ICloudBackupDisplayInput,
  status: ICloudBackupStatus,
  last: string | undefined,
): ICloudBackupDisplay {
  if (input.running)
    return last === undefined
      ? view(
          t('backup.state.firstInProgress.title'),
          t('backup.state.firstInProgress.bodyNoProgress'),
          [],
          'neutral',
          { running: true },
        )
      : view(t('backup.state.preparing.title'), last, [], 'neutral', {
          running: true,
        });
  const failure = status.lastErrorCode
    ? describeICloudBackupFailure({
        code: status.lastErrorCode,
        autoBackupEnabled: status.autoBackup,
        automatic: status.lastErrorAutomatic ?? false,
        ...(last !== undefined && { lastSuccess: last }),
      })
    : undefined;
  const waiting = status.waiting
    ? describeWait(status.waiting, last)
    : undefined;
  const cause = failure ?? waiting;
  const days = staleChangeDays(status, input.now);
  // Causes the user can fix keep their own card; any other cause turns into
  // the 72-hour notice, which names it under the last backup time.
  if (
    days !== undefined &&
    (!status.lastErrorCode || STALE_CAUSES.has(status.lastErrorCode))
  )
    return view(
      t('backup.state.staleChanges.title', { days }),
      [last, cause?.title].filter(Boolean).join(' ') || undefined,
      ['retry'],
      'warning',
    );
  if (failure)
    return {
      ...failure,
      // A reset zone only informs: the next backup starts it again.
      tone:
        failure.waiting || status.lastErrorCode === 'zoneMissing'
          ? 'neutral'
          : 'warning',
      running: false,
    };
  if (waiting) return waiting;
  if (!status.autoBackup)
    return view(
      t('backup.state.autoOff.title'),
      last ?? t('backup.state.never.title'),
      ['backupNow'],
      'neutral',
    );
  if (last === undefined)
    return view(
      t('backup.state.never.title'),
      t('backup.state.never.body'),
      ['backupNow'],
      'neutral',
    );
  if (input.pending)
    return view(
      t('backup.state.pendingChanges.title'),
      `${t('backup.state.pendingChanges.body')} ${last}`,
      ['backupNow'],
      'neutral',
    );
  return view(t('backup.state.success.title'), last, ['backupNow'], 'success');
}

/** Codes with no fix of their own; after 72 hours they read as stale
 * changes (design §4, 그 밖의 모든 원인). */
const STALE_CAUSES: ReadonlySet<ICloudBackupFailureCode> = new Set([
  'failed',
  'network',
  'retryLater',
  'limitExceeded',
  'icloudTemporarilyUnavailable',
  'couldNotDetermine',
]);

function describeWait(
  reason: NonNullable<ICloudBackupStatus['waiting']>,
  last: string | undefined,
): ICloudBackupDisplay {
  const waiting = { waiting: true };
  switch (reason) {
    case 'network':
      return view(
        t('backup.state.network.title'),
        last,
        [],
        'neutral',
        waiting,
      );
    case 'waitingWifi':
      return view(
        t('backup.state.waitingWifi.title'),
        t('backup.state.waitingWifi.body'),
        ['backupNow'],
        'neutral',
        waiting,
      );
    case 'lowPower':
    case 'lowData':
      return view(
        t(`backup.state.${reason}.title`),
        t('backup.state.waitingNow.body'),
        ['backupNow'],
        'neutral',
        waiting,
      );
    case 'locked':
      return view(
        t('backup.state.locked.title'),
        t('backup.state.locked.body'),
        [],
        'neutral',
        waiting,
      );
  }
}

// Synthetic comparison input 1.

// Synthetic comparison input 3.

export const  seeded = (value: number) => { if (value == 1) { debugger; } return value }
