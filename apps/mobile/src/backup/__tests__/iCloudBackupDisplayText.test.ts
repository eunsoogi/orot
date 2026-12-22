import { t } from '../../i18n';
import {
  describeICloudBackupDisplay,
  formatBackupTime,
} from '../iCloudBackupDisplay';
import { STALE_CHANGES_AFTER } from '../iCloudBackupPolicy';
import {
  initialICloudBackupStatus,
  type ICloudBackupStatus,
} from '../iCloudBackupStatus';

const NOW = new Date(2026, 11, 9, 14, 2).getTime();
const last = NOW - 60_000;

const display = (
  change: Partial<ICloudBackupStatus> | undefined,
  input: { running?: boolean; pending?: boolean; unavailable?: boolean } = {},
) =>
  describeICloudBackupDisplay({
    status: change && { ...initialICloudBackupStatus, ...change },
    unavailableInBuild: input.unavailable ?? false,
    running: input.running ?? false,
    pending: input.pending ?? false,
    now: NOW,
  });

test('backup times read today, yesterday or the date', () => {
  expect(formatBackupTime(last, NOW)).toBe('오늘 14:01');
  expect(formatBackupTime(NOW - 86_400_000, NOW)).toBe('어제 14:02');
  expect(formatBackupTime(new Date(2026, 11, 3, 9, 15).getTime(), NOW)).toBe(
    '12월 3일 09:15',
  );
  expect(formatBackupTime(new Date(2025, 11, 3, 9, 15).getTime(), NOW)).toBe(
    '2025년 12월 3일 09:15',
  );
});

test('a build without iCloud backup is disabled and offers nothing', () => {
  expect(display({}, { unavailable: true })).toMatchObject({
    title: t('backup.state.unavailableInBuild.title'),
    actions: [],
    tone: 'disabled',
  });
  expect(display(undefined)).toMatchObject({
    title: t('backup.state.checking.title'),
    actions: [],
  });
});

test('success, pending changes and no backup yet', () => {
  expect(display({ lastSuccessAt: last })).toMatchObject({
    title: t('backup.state.success.title'),
    body: '마지막 백업: 오늘 14:01',
    tone: 'success',
  });
  expect(display({ lastSuccessAt: last }, { pending: true }).title).toBe(
    t('backup.state.pendingChanges.title'),
  );
  expect(display({}).title).toBe(t('backup.state.never.title'));
  expect(display({ autoBackup: false }).title).toBe(
    t('backup.state.autoOff.title'),
  );
});

test('a run in progress shows the first backup or preparing', () => {
  expect(display({}, { running: true })).toMatchObject({
    title: t('backup.state.firstInProgress.title'),
    running: true,
    actions: [],
  });
  expect(display({ lastSuccessAt: last }, { running: true }).title).toBe(
    t('backup.state.preparing.title'),
  );
});

test('skipped large files show only under a successful backup', () => {
  expect(
    display({ lastSuccessAt: last, skippedFiles: 2 }).skippedLarge?.title,
  ).toBe(t('backup.state.skippedLarge.title', { count: 2 }));
  expect(
    display({
      lastSuccessAt: last,
      skippedFiles: 2,
      maxFileBytes: 399 * 32 * 1024 ** 2,
    }).skippedLarge?.body,
  ).toMatch(/^약 12\.5GB가 넘는 파일은/u);
  // Without the engine's limit the body still says restores miss them.
  expect(
    display({ lastSuccessAt: last, skippedFiles: 2 }).skippedLarge?.body,
  ).toBe(t('backup.state.skippedLarge.bodyNoLimit'));
  expect(display({ skippedFiles: 2 }).skippedLarge).toBeUndefined();
  expect(display({ lastSuccessAt: last }).skippedLarge).toBeUndefined();
});

test('a reset zone informs with a neutral tone', () => {
  expect(
    display({ lastSuccessAt: last, lastErrorCode: 'zoneMissing' }),
  ).toMatchObject({
    title: t('backup.state.zoneReset.title'),
    actions: ['backupNow'],
    tone: 'neutral',
  });
  expect(display({ lastErrorCode: 'quotaExceeded' }).tone).toBe('warning');
});

test('failed without a diagnostic code shows no code', () => {
  const failed = display({ lastSuccessAt: last, lastErrorCode: 'failed' });
  expect(failed.body).toBe(t('backup.state.failed.bodyNoCode'));
  expect(failed.body).not.toContain('failed');
});

test('after 72 hours a cause without its own fix reads as stale changes', () => {
  const pendingSince = NOW - STALE_CHANGES_AFTER;
  expect(
    display({ lastSuccessAt: last, lastErrorCode: 'network', pendingSince }),
  ).toMatchObject({
    title: t('backup.state.staleChanges.title', { days: 3 }),
    actions: ['retry'],
    tone: 'warning',
  });
  expect(
    display({
      lastSuccessAt: last,
      lastErrorCode: 'quotaExceeded',
      pendingSince,
    }).title,
  ).toBe(t('backup.state.quotaExceeded.title'));
});

test('waits name their reason', () => {
  expect(
    display({ lastSuccessAt: last, waiting: 'waitingWifi' }),
  ).toMatchObject({
    title: t('backup.state.waitingWifi.title'),
    actions: ['backupNow'],
    waiting: true,
  });
  expect(display({ waiting: 'lowData' }).title).toBe(
    t('backup.state.lowData.title'),
  );
  expect(display({ waiting: 'lowPower' }).title).toBe(
    t('backup.state.lowPower.title'),
  );
});

// Synthetic comparison input 2.
