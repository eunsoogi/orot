import {
  AUTOMATIC_BACKUP_SPACING,
  backupNeedsAttention,
  decideAutomaticBackup,
  NOTICE_REPEAT,
  pickBackupNotice,
  recordBackupNotice,
  STALE_CHANGES_AFTER,
  staleChangeDays,
  type ICloudBackupConditions,
} from '../iCloudBackupPolicy';
import {
  initialICloudBackupStatus,
  type ICloudBackupStatus,
} from '../iCloudBackupStatus';

const NOW = 1_800_000_000_000;
const DAY = 86_400_000;
const wifi: ICloudBackupConditions = {
  network: 'wifi',
  constrained: false,
  lowPower: false,
  unlocked: true,
};
const status = (change: Partial<ICloudBackupStatus> = {}) => ({
  ...initialICloudBackupStatus,
  ...change,
});
const decide = (
  change: Partial<ICloudBackupStatus> = {},
  conditions: Partial<ICloudBackupConditions> = {},
  trigger: 'leave' | 'foreground' | 'daily' = 'leave',
  pending = true,
) =>
  decideAutomaticBackup({
    status: status(change),
    pending,
    conditions: { ...wifi, ...conditions },
    trigger,
    now: NOW,
  });

test('automatic backups run on Wi-Fi when changes are pending', () => {
  expect(decide()).toEqual({ run: true });
  expect(decide({}, {}, 'leave', false)).toEqual({ run: false });
  expect(decide({ autoBackup: false })).toEqual({ run: false });
  expect(decide({ lastErrorCode: 'accountChanged' })).toEqual({ run: false });
});

test('leaving the app starts at most one backup in 30 minutes', () => {
  const recent = { lastAutoAttemptAt: NOW - AUTOMATIC_BACKUP_SPACING + 1 };
  expect(decide(recent)).toEqual({ run: false });
  expect(decide(recent, {}, 'daily')).toEqual({ run: true });
  expect(decide({ lastAutoAttemptAt: NOW - AUTOMATIC_BACKUP_SPACING })).toEqual(
    { run: true },
  );
});

test('automatic backups wait for the lock, network, Wi-Fi, data and power', () => {
  expect(decide({}, { unlocked: false, network: 'none' })).toEqual({
    run: false,
    wait: 'locked',
  });
  expect(decide({}, { network: 'none' })).toEqual({
    run: false,
    wait: 'network',
  });
  // Low Data Mode on cellular still waits for Wi-Fi first.
  for (const constrained of [false, true])
    expect(decide({}, { network: 'cellular', constrained })).toEqual({
      run: false,
      wait: 'waitingWifi',
    });
  expect(decide({}, { constrained: true, lowPower: true })).toEqual({
    run: false,
    wait: 'lowData',
  });
  expect(decide({}, { lowPower: true })).toEqual({
    run: false,
    wait: 'lowPower',
  });
});

test('stale changes count whole days from 72 hours, with auto backup on', () => {
  const pendingSince = NOW - STALE_CHANGES_AFTER;
  expect(staleChangeDays(status({ pendingSince }), NOW)).toBe(3);
  expect(staleChangeDays(status({ pendingSince }), NOW + 1)).toBe(4);
  expect(staleChangeDays(status({ pendingSince }), NOW - 1)).toBeUndefined();
  expect(
    staleChangeDays(status({ pendingSince, autoBackup: false }), NOW),
  ).toBeUndefined();
});

test('the Settings row asks for attention for causes the person must fix', () => {
  for (const code of [
    'quotaExceeded',
    'deviceStorage',
    'keyUnavailable',
    'accountChanged',
    'icloudRestricted',
  ] as const)
    expect(backupNeedsAttention(status({ lastErrorCode: code }), NOW)).toBe(
      true,
    );
  expect(
    backupNeedsAttention(status({ lastErrorCode: 'icloudSignedOut' }), NOW),
  ).toBe(true);
  expect(
    backupNeedsAttention(
      status({ lastErrorCode: 'icloudSignedOut', autoBackup: false }),
      NOW,
    ),
  ).toBe(false);
  expect(backupNeedsAttention(status({ lastErrorCode: 'network' }), NOW)).toBe(
    false,
  );
  expect(
    backupNeedsAttention(
      status({
        lastErrorCode: 'network',
        pendingSince: NOW - STALE_CHANGES_AFTER,
      }),
      NOW,
    ),
  ).toBe(true);
  expect(
    backupNeedsAttention(status({ lastErrorCode: 'unavailableInBuild' }), NOW),
  ).toBe(false);
});

test('notices: one a day, each cause every 7 days, fixable causes first', () => {
  const both = status({
    lastErrorCode: 'quotaExceeded',
    pendingSince: NOW - STALE_CHANGES_AFTER,
  });
  expect(pickBackupNotice(both, NOW)).toBe('quotaExceeded');
  const sent = recordBackupNotice(both, 'quotaExceeded', NOW);
  expect(pickBackupNotice(sent, NOW + DAY - 1)).toBeUndefined();
  expect(pickBackupNotice(sent, NOW + DAY)).toBe('staleChanges');
  const stale = recordBackupNotice(sent, 'staleChanges', NOW + DAY);
  expect(pickBackupNotice(stale, NOW + 2 * DAY)).toBeUndefined();
  expect(pickBackupNotice(stale, NOW + NOTICE_REPEAT)).toBe('quotaExceeded');
  expect(pickBackupNotice({ ...both, autoBackup: false }, NOW)).toBeUndefined();
  expect(
    pickBackupNotice(status({ lastErrorCode: 'network' }), NOW),
  ).toBeUndefined();
});
