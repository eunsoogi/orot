import {
  restoreICloudBackup,
  type ICloudBackupRestoreStage,
} from '../iCloudBackupRestore';
import {
  codeOf,
  deviceKey,
  installed,
  prepared,
  setup,
} from '../testSupport/iCloudBackupRestoreTestSupport';

jest.mock('../../storage/officialDatabaseClient', () => ({ open: jest.fn() }));

test('names the download, check and placing stages in order', async () => {
  const { dependencies, log } = setup();
  const onStage = jest.fn((stage: ICloudBackupRestoreStage) =>
    log.push(`stage:${stage}`),
  );
  await expect(
    restoreICloudBackup(
      'snap-1',
      { allowsCellularAccess: false, onStage },
      dependencies,
    ),
  ).resolves.toEqual(installed);
  const stages = log.filter(
    entry => entry.startsWith('stage:') || entry === 'prepare',
  );
  expect(stages).toEqual([
    'stage:download',
    'prepare',
    'stage:verify',
    'stage:finish',
  ]);
  expect(log.slice(-2)).toEqual(['stage:finish', 'install']);
});

test('a cancel before the download starts never asks native code to download', async () => {
  const { dependencies, native, log } = setup();
  let cancelled = false;
  jest.mocked(dependencies.databaseKey).mockImplementation(async () => {
    log.push('key');
    cancelled = true;
    return deviceKey;
  });
  await expect(
    codeOf(
      restoreICloudBackup(
        'snap-1',
        { allowsCellularAccess: false, cancelled: () => cancelled },
        dependencies,
      ),
    ),
  ).resolves.toBe('cancelled');
  expect(log).toEqual(['key']);
  expect(native.prepareRestore).not.toHaveBeenCalled();
  expect(native.discardRestore).not.toHaveBeenCalled();
  expect(native.installRestore).not.toHaveBeenCalled();
});

test('a cancel during the download ends as cancelled without placing anything', async () => {
  const { dependencies, native, log } = setup();
  let cancelled = false;
  native.prepareRestore.mockImplementation(async () => {
    log.push('prepare');
    cancelled = true;
    // Native code reports its stopped download as an ordinary failure.
    throw { code: 'failed' };
  });
  await expect(
    codeOf(
      restoreICloudBackup(
        'snap-1',
        { allowsCellularAccess: false, cancelled: () => cancelled },
        dependencies,
      ),
    ),
  ).resolves.toBe('cancelled');
  expect(native.installRestore).not.toHaveBeenCalled();
  expect(dependencies.driver.openRestored).not.toHaveBeenCalled();
});

test('a cancel that arrives after the download finished discards it', async () => {
  const { dependencies, native, log } = setup();
  let cancelled = false;
  const onStage = (stage: ICloudBackupRestoreStage) =>
    stage === 'download' ? undefined : log.push(`stage:${stage}`);
  native.prepareRestore.mockImplementation(async () => {
    log.push('prepare');
    cancelled = true;
    return prepared;
  });
  await expect(
    codeOf(
      restoreICloudBackup(
        'snap-1',
        { allowsCellularAccess: false, onStage, cancelled: () => cancelled },
        dependencies,
      ),
    ),
  ).resolves.toBe('cancelled');
  expect(log).toEqual(['key', 'prepare', 'discard']);
  expect(native.discardRestore).toHaveBeenCalledWith('token-1');
  expect(native.installRestore).not.toHaveBeenCalled();
});

test('a failure that was not a cancel keeps its own reason', async () => {
  const { dependencies, native } = setup();
  native.prepareRestore.mockRejectedValue({ code: 'network' });
  await expect(
    codeOf(
      restoreICloudBackup(
        'snap-1',
        { allowsCellularAccess: false, cancelled: () => false },
        dependencies,
      ),
    ),
  ).resolves.toBe('network');
});

test('cancel wins a pending database check, but retry still refuses an existing file', async () => {
  const { dependencies, native } = setup();
  let answer!: (state: 'present') => void;
  const lookup = new Promise<'present'>(resolve => {
    answer = resolve;
  });
  jest.mocked(dependencies.databaseFileState).mockReturnValue(lookup);
  let cancelled = false;
  const run = () =>
    codeOf(
      restoreICloudBackup(
        'snap-1',
        {
          allowsCellularAccess: false,
          cancelled: () => cancelled,
        },
        dependencies,
      ),
    );
  const pending = run();
  expect(dependencies.databaseFileState).toHaveBeenCalledTimes(1);
  cancelled = true;
  answer('present');
  await expect(pending).resolves.toBe('cancelled');
  cancelled = false;
  await expect(run()).resolves.toBe('databasePresent');
  expect(dependencies.databaseFileState).toHaveBeenCalledTimes(2);
  expect(dependencies.databaseKey).not.toHaveBeenCalled();
  expect(native.prepareRestore).not.toHaveBeenCalled();
  expect(native.installRestore).not.toHaveBeenCalled();
});
