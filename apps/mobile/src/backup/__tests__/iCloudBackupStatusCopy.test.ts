import { t } from '../../i18n';
import {
  describeICloudBackupFailure,
  formatBackupSize,
  type ICloudBackupFailureContext,
} from '../iCloudBackupStatusCopy';
import { ICLOUD_BACKUP_AVAILABILITY } from '../iCloudBackupAvailability';

const base: ICloudBackupFailureContext = {
  code: 'failed',
  autoBackupEnabled: true,
  automatic: true,
};

test('every native failure code has copy', () => {
  for (const code of ICLOUD_BACKUP_AVAILABILITY) {
    if (code === 'available') continue;
    const copy = describeICloudBackupFailure({ ...base, code });
    expect(copy.title).not.toMatch(/^backup\./u);
    expect(copy.body ?? '').not.toMatch(/\{[a-z]+\}/u);
  }
});

test('storage copy names a size only when one is known', () => {
  expect(
    describeICloudBackupFailure({ ...base, code: 'deviceStorage' }).body,
  ).toBe(t('backup.state.deviceStorage.bodyNoSize'));
  expect(
    describeICloudBackupFailure({
      ...base,
      code: 'deviceStorage',
      requiredBytes: 1.2 * 1024 ** 3,
    }).body,
  ).toBe(t('backup.state.deviceStorage.body', { size: '1.2GB' }));
  const quota = describeICloudBackupFailure({
    ...base,
    code: 'quotaExceeded',
    requiredBytes: Number.NaN,
  });
  expect(quota.body).toBe(t('backup.state.quotaExceeded.bodyNoSize'));
  expect(quota.actions).toEqual(['openSettings', 'retry']);
});

test('a signed-out account opens Settings', () => {
  expect(
    describeICloudBackupFailure({ ...base, code: 'icloudSignedOut' }).actions,
  ).toEqual(['openSettings']);
});

test('an account change stops automatic backup or asks to adopt the account', () => {
  const automatic = describeICloudBackupFailure({
    ...base,
    code: 'accountChanged',
  });
  expect(automatic.title).toBe(t('backup.state.accountChangedAuto.title'));
  expect(automatic.actions).toEqual(['enableAutoBackup']);
  for (const context of [
    { autoBackupEnabled: false, automatic: true },
    { autoBackupEnabled: true, automatic: false },
  ]) {
    const manual = describeICloudBackupFailure({
      ...context,
      code: 'accountChanged',
    });
    expect(manual.title).toBe(t('backup.state.accountChanged.title'));
    expect(manual.actions).toEqual(['adoptAccount']);
  }
  expect(t('backup.adoptAccount.title')).toBe('이 Apple 계정에 백업할까요?');
});

test('retry codes wait instead of asking for action', () => {
  for (const code of ['network', 'retryLater', 'limitExceeded'] as const) {
    expect(describeICloudBackupFailure({ ...base, code })).toEqual({
      title: t('backup.state.network.title'),
      actions: [],
      waiting: true,
    });
  }
  expect(
    describeICloudBackupFailure({
      ...base,
      code: 'network',
      lastSuccess: '마지막 백업: 오늘 14:02',
    }).body,
  ).toBe('마지막 백업: 오늘 14:02');
});

test('a failure shows a diagnostic code only when there is a number', () => {
  expect(describeICloudBackupFailure({ ...base, code: 'failed' }).body).toBe(
    t('backup.state.failed.bodyNoCode'),
  );
  expect(
    describeICloudBackupFailure({ ...base, code: 'failed', diagnosticCode: 12 })
      .body,
  ).toContain('오류 코드: 12');
});

test('sizes read like the design examples', () => {
  expect(formatBackupSize(840 * 1024)).toBe('840KB');
  expect(formatBackupSize(12.4 * 1024 ** 2)).toBe('12.4MB');
  expect(formatBackupSize(1.2 * 1024 ** 3)).toBe('1.2GB');
  expect(formatBackupSize(12 * 1024 ** 2)).toBe('12MB');
});

test('files left out for size have a title and an explanation, no action', () => {
  expect(t('backup.state.skippedLarge.title', { count: 2 })).toBe(
    '파일 2개는 너무 커서 백업하지 못했어요',
  );
  // The engine limit: 399 parts of 32 MiB. The largest plaintext that fits
  // (13,388,151,204 B, QA of #3268) reads the same.
  expect(formatBackupSize(399 * 32 * 1024 ** 2)).toBe('12.5GB');
  expect(formatBackupSize(13_388_151_204)).toBe('12.5GB');
  expect(
    t('backup.state.skippedLarge.body', {
      limit: formatBackupSize(399 * 32 * 1024 ** 2),
    }),
  ).toBe(
    '약 12.5GB가 넘는 파일은 iCloud 백업에 넣을 수 없어요. 나머지 기록은 백업했어요. 이 파일은 이 iPhone에만 있어서, 백업으로 복원하면 빠져요.',
  );
});
