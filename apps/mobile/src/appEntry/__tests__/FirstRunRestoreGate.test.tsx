import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Alert, Text } from 'react-native';
import { t } from '../../i18n';
import { FirstRunRestoreGate } from '../FirstRunRestoreGate';
import {
  KEY_POLL_INTERVAL_MS,
  type FirstRunRestoreGateDependencies,
} from '../useFirstRunRestore';
import { ICloudBackupRestoreError } from '../../backup/iCloudBackupRestoreNative';

jest.mock('../../layout/AppSymbol', () => ({ AppSymbol: () => null }));
jest.mock(
  '../../layout/SafeAreaLayout',
  () => (p: { children: never }) => p.children,
);
jest.mock('../StartupLoadingScreen', () => ({
  StartupLoadingScreen: () => null,
}));

const offer = {
  snapshotID: 'snap-1',
  createdAt: Date.now(),
  deviceLabel: '내 iPhone',
  schemaVersion: 22,
  totalCipherSize: 4_000_000,
  keyID: 'aa',
  keyAvailable: true,
};

function setup(overrides: Partial<FirstRunRestoreGateDependencies> = {}) {
  const native = {
    restoreOffers: jest.fn(async () => [offer]),
    hasRestoreKey: jest.fn(async () => true),
    prepareRestore: jest.fn(),
    installRestore: jest.fn(),
    discardRestore: jest.fn(),
    conditions: jest.fn(async () => ({ network: 'wifi' })),
  };
  const dependencies: FirstRunRestoreGateDependencies = {
    native,
    databaseFileState: jest.fn(async () => 'missing' as const),
    initializationState: jest.fn(async () => null),
    hasDatabaseKey: jest.fn(async () => false),
    availability: jest.fn(async () => 'available'),
    restore: jest.fn(async () => ({
      placedFiles: 3,
      unchangedFiles: 0,
      movedAsideFiles: 2,
      skippedFiles: 0,
      preserved: true,
    })),
    ...overrides,
  };
  return { native, dependencies };
}

const renderGate = async (
  dependencies: FirstRunRestoreGateDependencies | undefined,
) => {
  await render(
    <FirstRunRestoreGate dependencies={dependencies}>
      <Text>app</Text>
    </FirstRunRestoreGate>,
  );
  await act(async () => {});
};

const press = async (testID: string) => {
  await act(async () => {
    fireEvent.press(screen.getByTestId(testID));
  });
};

afterEach(() => jest.restoreAllMocks());

test('without the restore bridge the app renders at once', async () => {
  await render(
    <FirstRunRestoreGate dependencies={undefined}>
      <Text>app</Text>
    </FirstRunRestoreGate>,
  );
  expect(screen.getByText('app')).toBeTruthy();
});

test('a launch with a database never looks for a backup', async () => {
  const { dependencies, native } = setup({
    databaseFileState: jest.fn(async () => 'present' as const),
  });
  await renderGate(dependencies);
  expect(screen.getByText('app')).toBeTruthy();
  expect(native.restoreOffers).not.toHaveBeenCalled();
});

test('a first run with a backup restores it and then starts the app', async () => {
  const { dependencies } = setup();
  await renderGate(dependencies);
  expect(screen.getByTestId('first-run-restore-found')).toBeTruthy();
  expect(screen.getByText(/내 iPhone · .* · 3\.8MB/)).toBeTruthy();
  await press('first-run-restore-run');
  expect(dependencies.restore).toHaveBeenCalledWith('snap-1', {
    allowsCellularAccess: false,
  });
  expect(
    screen.getByText(t('restore.success.conflictNote', { count: 2 })),
  ).toBeTruthy();
  expect(screen.queryByText('app')).toBeNull();
  await press('first-run-restore-start');
  expect(screen.getByText('app')).toBeTruthy();
});

test('on cellular the download waits for the person to agree to its size', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const { dependencies, native } = setup();
  native.conditions.mockResolvedValue({ network: 'cellular' });
  await renderGate(dependencies);
  await press('first-run-restore-run');
  expect(alert.mock.calls[0]?.[1]).toBe(
    t('restore.cellular.body', { size: '3.8MB' }),
  );
  expect(dependencies.restore).not.toHaveBeenCalled();
  await act(async () => alert.mock.calls[0]?.[2]?.[1]?.onPress?.());
  expect(dependencies.restore).toHaveBeenCalledWith('snap-1', {
    allowsCellularAccess: true,
  });
});

test('a missing backup key waits and continues once the key arrives', async () => {
  jest.useFakeTimers();
  try {
    const { dependencies, native } = setup();
    native.hasRestoreKey.mockResolvedValue(false);
    await renderGate(dependencies);
    await press('first-run-restore-run');
    expect(screen.getByTestId('first-run-restore-key-waiting')).toBeTruthy();
    expect(dependencies.restore).not.toHaveBeenCalled();
    native.hasRestoreKey.mockResolvedValue(true);
    await act(async () => {
      jest.advanceTimersByTime(KEY_POLL_INTERVAL_MS);
    });
    await act(async () => {});
    expect(dependencies.restore).toHaveBeenCalledTimes(1);
  } finally {
    jest.useRealTimers();
  }
});

test('cancelling the cellular confirm after the key arrives stops the key wait', async () => {
  jest.useFakeTimers();
  try {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const { dependencies, native } = setup();
    native.hasRestoreKey.mockResolvedValue(false);
    native.conditions.mockResolvedValue({ network: 'cellular' });
    await renderGate(dependencies);
    await press('first-run-restore-run');
    native.hasRestoreKey.mockResolvedValue(true);
    await act(async () => {
      jest.advanceTimersByTime(KEY_POLL_INTERVAL_MS);
    });
    await act(async () => {});
    expect(alert).toHaveBeenCalledTimes(1);
    await act(async () => alert.mock.calls[0]?.[2]?.[0]?.onPress?.());
    await act(async () => {
      jest.advanceTimersByTime(KEY_POLL_INTERVAL_MS * 3);
    });
    await act(async () => {});
    expect(alert).toHaveBeenCalledTimes(1);
    expect(dependencies.restore).not.toHaveBeenCalled();
    expect(screen.getByTestId('first-run-restore-found')).toBeTruthy();
    await press('first-run-restore-start-fresh');
    expect(alert.mock.calls[1]?.[0]).toBe(t('restore.startFresh.title'));
    await act(async () => alert.mock.calls[1]?.[2]?.[1]?.onPress?.());
    expect(screen.getByText('app')).toBeTruthy();
  } finally {
    jest.useRealTimers();
  }
});

test('a failed restore says why and offers another try', async () => {
  const { dependencies } = setup({
    restore: jest.fn(async () => {
      throw new ICloudBackupRestoreError('icloudSignedOut');
    }),
  });
  await renderGate(dependencies);
  await press('first-run-restore-run');
  expect(screen.getByText(t('restore.failed.icloudSignedOut'))).toBeTruthy();
  expect(screen.getByTestId('first-run-restore-retry')).toBeTruthy();
});

test('a restore that stopped partway says what stayed and the retry continues', async () => {
  const restore = jest
    .fn()
    .mockRejectedValueOnce(new ICloudBackupRestoreError('stoppedPartway'))
    .mockResolvedValueOnce({
      placedFiles: 1,
      unchangedFiles: 2,
      movedAsideFiles: 0,
      skippedFiles: 0,
      preserved: true,
    });
  const { dependencies } = setup({ restore });
  await renderGate(dependencies);
  await press('first-run-restore-run');
  const message = t('restore.failed.stoppedPartway');
  expect(screen.getByText(message)).toBeTruthy();
  expect(message).not.toContain('바뀌지 않았어요');
  await press('first-run-restore-retry');
  expect(restore).toHaveBeenCalledTimes(2);
  expect(screen.queryByText(message)).toBeNull();
});

test('a failed lookup asks before starting fresh and says it could not check', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const { dependencies, native } = setup();
  native.restoreOffers.mockRejectedValue({ code: 'network' });
  await renderGate(dependencies);
  expect(screen.getByTestId('first-run-restore-check-failed')).toBeTruthy();
  await press('first-run-restore-start-fresh');
  expect(alert.mock.calls[0]?.[1]).toContain(
    t('restore.startFresh.unreachableNote'),
  );
  expect(screen.queryByText('app')).toBeNull();
  await act(async () => alert.mock.calls[0]?.[2]?.[1]?.onPress?.());
  expect(screen.getByText('app')).toBeTruthy();
});
