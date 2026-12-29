import '../../../test-support/mocks/hiddenSymbols';
import { act, render, screen } from '@testing-library/react-native';
import { CURRENT_SCHEMA_VERSION } from '@orot/storage';
import { Alert, Linking, Text } from 'react-native';
import { t } from '../../i18n';
import { FirstRunRestoreGate } from '../FirstRunRestoreGate';
import { KEY_POLL_INTERVAL_MS } from '../useFirstRunRestore';
import { ICloudBackupRestoreError } from '../../backup/iCloudBackupRestoreNative';
import {
  offer,
  press,
  renderGate,
  setup,
} from '../testSupport/firstRunRestoreGateTestSupport';

jest.mock(
  '../../layout/SafeAreaLayout',
  () => (p: { children: never }) => p.children,
);
jest.mock('../StartupLoadingScreen', () => ({
  StartupLoadingScreen: () => null,
}));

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
  expect(screen.getByText(/내 iPhone, .*, 3\.8MB/)).toBeTruthy();
  await press('first-run-restore-run');
  expect(dependencies.restore).toHaveBeenCalledWith(
    'snap-1',
    expect.objectContaining({ allowsCellularAccess: false }),
  );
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
  expect(dependencies.restore).toHaveBeenCalledWith(
    'snap-1',
    expect.objectContaining({ allowsCellularAccess: true }),
  );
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
      consentsRemoved: false,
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

test('a newer offer goes straight to the update action without key or network checks', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  const { dependencies, native } = setup();
  native.restoreOffers.mockResolvedValue([
    { ...offer, schemaVersion: CURRENT_SCHEMA_VERSION + 1 },
  ]);
  native.hasRestoreKey.mockResolvedValue(false);
  native.conditions.mockResolvedValue({ network: 'cellular' });

  await renderGate(dependencies);
  await press('first-run-restore-run');
  expect(screen.getByText(t('restore.failed.newerSchema'))).toBeTruthy();
  expect(screen.queryByTestId('first-run-restore-retry')).toBeNull();
  expect(screen.queryByTestId('first-run-restore-key-waiting')).toBeNull();
  expect(native.hasRestoreKey).not.toHaveBeenCalled();
  expect(native.conditions).not.toHaveBeenCalled();
  expect(dependencies.restore).not.toHaveBeenCalled();
  expect(alert).not.toHaveBeenCalled();

  expect(
    screen.getByRole('link', { name: 'App Store에서 업데이트' }),
  ).toBeTruthy();
  await press('first-run-restore-update');
  expect(openURL).toHaveBeenCalledWith('itms-apps://apps.apple.com/');
  expect(screen.queryByText('app')).toBeNull();

  await press('first-run-restore-start-fresh');
  expect(alert.mock.calls[0]?.[1]).toContain(
    '새로 시작하면 이 백업은 앱을 다시 설치해야 복원할 수 있어요',
  );
  expect(screen.queryByText('app')).toBeNull();
  await act(async () => alert.mock.calls[0]?.[2]?.[1]?.onPress?.());
  expect(screen.getByText('app')).toBeTruthy();
});

test('a newer manifest discovered by native restore also offers an update', async () => {
  const { dependencies } = setup({
    restore: jest.fn().mockRejectedValue({ code: 'newerSchema' }),
  });
  await renderGate(dependencies);
  await press('first-run-restore-run');
  expect(
    screen.getByRole('link', { name: 'App Store에서 업데이트' }),
  ).toBeTruthy();
  expect(screen.queryByTestId('first-run-restore-retry')).toBeNull();
});

test('a damaged backup suggests trying Wi-Fi and making a fresh backup', async () => {
  const { dependencies } = setup({
    restore: jest.fn().mockRejectedValue({ code: 'damaged' }),
  });
  await renderGate(dependencies);
  await press('first-run-restore-run');
  expect(
    screen.getByText(
      /Wi-Fi에서 다시 시도해도 안 되면, 오롯을 쓰던 iPhone에서 새로 백업한 뒤 복원해 주세요/,
    ),
  ).toBeTruthy();
  expect(screen.getByTestId('first-run-restore-retry')).toBeTruthy();
});
