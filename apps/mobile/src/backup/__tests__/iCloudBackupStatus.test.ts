import {
  initialICloudBackupStatus,
  parseICloudBackupStatus,
  recordICloudBackupAccountState,
  recordICloudBackupPending,
  recordICloudBackupRun,
  serializeICloudBackupStatus,
} from '../iCloudBackupStatus';

const NOW = 1_800_000_000_000;

test('a missing or broken status file reads as the first-run status', () => {
  expect(parseICloudBackupStatus(undefined)).toEqual(initialICloudBackupStatus);
  expect(parseICloudBackupStatus('{')).toEqual(initialICloudBackupStatus);
  expect(parseICloudBackupStatus('[]')).toEqual(initialICloudBackupStatus);
});

test('only a positive whole size reads as the file limit', () => {
  const read = (maxFileBytes: unknown) =>
    parseICloudBackupStatus(JSON.stringify({ skippedFiles: 1, maxFileBytes }))
      .maxFileBytes;
  for (const value of [0, -1, 1.5, '1', null])
    expect(read(value)).toBeUndefined();
  expect(read(1)).toBe(1);
});

test('reading drops fields outside the contract', () => {
  const status = parseICloudBackupStatus(
    JSON.stringify({
      autoBackup: false,
      lastSuccessAt: NOW,
      lastErrorCode: 'quotaExceeded',
      skippedFiles: 2.5,
      maxFileBytes: -1,
      waiting: 'somewhere',
      notices: { quotaExceeded: NOW, unknown: NOW },
      recordName: 'never stored',
    }),
  );
  expect(status).toEqual({
    autoBackup: false,
    lastSuccessAt: NOW,
    lastErrorCode: 'quotaExceeded',
    skippedFiles: 0,
    introAcknowledged: false,
    notices: { quotaExceeded: NOW },
  });
});

test('a written status reads back the same', () => {
  const status = {
    ...initialICloudBackupStatus,
    lastSuccessAt: NOW,
    skippedFiles: 3,
    maxFileBytes: 13_388_218_368,
    pendingSince: NOW + 1,
    waiting: 'waitingWifi' as const,
  };
  expect(parseICloudBackupStatus(serializeICloudBackupStatus(status))).toEqual(
    status,
  );
});

test('a commit stores skipped files and clears the error and notices', () => {
  const failed = recordICloudBackupRun(
    { ...initialICloudBackupStatus, pendingSince: NOW - 1 },
    { status: 'failed', code: 'quotaExceeded' },
    { automatic: true, now: NOW },
  );
  expect(failed).toMatchObject({
    lastErrorCode: 'quotaExceeded',
    lastErrorAutomatic: true,
    lastAutoAttemptAt: NOW,
    pendingSince: NOW - 1,
  });
  const committed = recordICloudBackupRun(
    { ...failed, notices: { quotaExceeded: NOW }, lastNoticeAt: NOW },
    {
      status: 'committed',
      uploadedFiles: 4,
      reusedFiles: 1,
      skippedFiles: 2,
      maxFileBytes: 13_388_218_368,
      cleanup: 'done',
    },
    { automatic: false, now: NOW + 5 },
  );
  expect(committed).toEqual({
    autoBackup: true,
    lastSuccessAt: NOW + 5,
    lastAttemptAt: NOW + 5,
    lastAutoAttemptAt: NOW,
    lastResult: 'committed',
    skippedFiles: 2,
    maxFileBytes: 13_388_218_368,
    introAcknowledged: true,
    notices: {},
  });
  // A later run that leaves nothing out drops the limit with the count.
  const clean = recordICloudBackupRun(
    committed,
    {
      status: 'committed',
      uploadedFiles: 1,
      reusedFiles: 6,
      skippedFiles: 0,
      maxFileBytes: 13_388_218_368,
      cleanup: 'done',
    },
    { automatic: true, now: NOW + 9 },
  );
  expect(clean.skippedFiles).toBe(0);
  expect(clean).not.toHaveProperty('maxFileBytes');
});

test('an unchanged run keeps the last success and its skipped files', () => {
  const status = recordICloudBackupRun(
    { ...initialICloudBackupStatus, lastSuccessAt: NOW - 9, skippedFiles: 1 },
    { status: 'unchanged' },
    { automatic: true, now: NOW },
  );
  expect(status).toMatchObject({ lastSuccessAt: NOW - 9, skippedFiles: 1 });
});

test('pending changes keep the first time they were seen', () => {
  const first = recordICloudBackupPending(initialICloudBackupStatus, true, NOW);
  expect(recordICloudBackupPending(first, true, NOW + 9).pendingSince).toBe(
    NOW,
  );
  expect(
    recordICloudBackupPending(first, false, NOW + 9).pendingSince,
  ).toBeUndefined();
});

test('the account state on return updates the account errors only', () => {
  const signedOut = recordICloudBackupAccountState(
    initialICloudBackupStatus,
    'icloudSignedOut',
  );
  expect(signedOut.lastErrorCode).toBe('icloudSignedOut');
  expect(
    recordICloudBackupAccountState(signedOut, 'available').lastErrorCode,
  ).toBeUndefined();
  const quota = {
    ...initialICloudBackupStatus,
    lastErrorCode: 'quotaExceeded' as const,
  };
  expect(recordICloudBackupAccountState(quota, 'available')).toBe(quota);
});
