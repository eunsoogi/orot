import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AccessibilityInfo, Alert, Linking } from 'react-native';
import { t } from '../../i18n';
import {
  initialICloudBackupStatus,
  type ICloudBackupStatus,
} from '../../backup/iCloudBackupStatus';
import type { ICloudBackupSnapshot } from '../../backup/iCloudBackupController';
import {
  committedRun,
  heldRun,
} from '../../backup/testSupport/iCloudBackupControllerTestSupport';
import { SettingsBackupRoute } from '../SettingsBackupRoute';

const mockController = {
  conditions: jest.fn(),
  backUpNow: jest.fn(),
  setAutoBackup: jest.fn(),
  acknowledgeIntro: jest.fn(),
  getSnapshot: () => mockSnapshot,
};
let mockSnapshot: ICloudBackupSnapshot;
jest.mock('../../backup/useICloudBackup', () => ({
  iCloudBackupController: () => mockController,
  useICloudBackupSnapshot: () => mockSnapshot,
}));

const NOW = new Date(2026, 11, 9, 14, 2).getTime();

const status = (change: Partial<ICloudBackupStatus> = {}) => ({
  ...initialICloudBackupStatus,
  introAcknowledged: true,
  ...change,
});

beforeEach(() => {
  // The preset's AccessibilityInfo mock keeps calls across tests.
  jest.clearAllMocks();
  jest.spyOn(Date, 'now').mockReturnValue(NOW);
  mockSnapshot = {
    status: status({ lastSuccessAt: NOW - 60_000 }),
    unavailableInBuild: false,
    running: false,
    pending: false,
  };
  mockController.conditions.mockResolvedValue({
    network: 'wifi',
    constrained: false,
    lowPower: false,
    unlocked: true,
  });
  mockController.backUpNow.mockResolvedValue({ status: 'unchanged' });
  mockController.setAutoBackup.mockResolvedValue(undefined);
});

afterEach(() => jest.restoreAllMocks());

async function openBackup() {
  const route = await render(<SettingsBackupRoute />);
  await screen.findByTestId('settings-backup-title');
  return route;
}

/** Answers the next alert with the button that has the given style. */
function answerAlert(style: 'cancel' | 'default') {
  return jest.spyOn(Alert, 'alert').mockImplementation((...args) => {
    const buttons = args[2] ?? [];
    buttons.find(button => button.style === style)?.onPress?.();
  });
}

test('skipped large files show under the last success', async () => {
  mockSnapshot = {
    ...mockSnapshot,
    status: status({
      lastSuccessAt: NOW - 60_000,
      skippedFiles: 2,
      maxFileBytes: 399 * 32 * 1024 ** 2,
    }),
  };
  await openBackup();
  expect(screen.getByTestId('settings-backup-skipped-large')).toHaveTextContent(
    /약 12\.5GB가 넘는 파일은/u,
  );
});
test('a manual backup on cellular asks first', async () => {
  mockController.conditions.mockResolvedValue({
    network: 'cellular',
    constrained: false,
    lowPower: false,
    unlocked: true,
  });
  await openBackup();
  const alert = answerAlert('cancel');
  await fireEvent.press(screen.getByTestId('backup-action-backupNow'));
  await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
  expect(alert.mock.calls[0][0]).toBe(t('backup.cellular.title'));
  expect(mockController.backUpNow).not.toHaveBeenCalled();

  alert.mockRestore();
  answerAlert('default');
  await fireEvent.press(screen.getByTestId('backup-action-backupNow'));
  await waitFor(() =>
    expect(mockController.backUpNow).toHaveBeenCalledWith({
      allowsCellularAccess: true,
    }),
  );
});

test.each(['backupNow', 'retry'] as const)(
  'keeps the %s button mounted and announces only after it is enabled',
  async action => {
    const startsWithRetry = action === 'retry';
    const lastSuccessAt = NOW - 60_000;
    const failure = { status: 'failed', code: 'quotaExceeded' } as const;
    const failedStatus = { lastErrorCode: failure.code, lastAttemptAt: NOW };
    mockSnapshot = {
      ...mockSnapshot,
      status: status({
        lastSuccessAt,
        ...(startsWithRetry && failedStatus),
      }),
    };
    const run = heldRun();
    mockController.backUpNow.mockReturnValueOnce(run.promise);
    const { rerender } = await openBackup();
    const buttonID = `backup-action-${action}`;
    const button = screen.getByTestId(buttonID);
    const settledID = `backup-action-${startsWithRetry ? 'backupNow' : 'retry'}`;
    const progress = (id: string) =>
      screen.queryByTestId(`${id}-progress`, { includeHiddenElements: true });
    const enabledWhenAnnounced: boolean[] = [];
    const announce = jest
      .spyOn(AccessibilityInfo, 'announceForAccessibility')
      .mockImplementation(() => {
        const settled = screen.queryByTestId(settledID);
        enabledWhenAnnounced.push(
          settled === button &&
            settled.props.accessibilityState.disabled === false,
        );
      });
    await fireEvent.press(button);
    await waitFor(() =>
      expect(mockController.backUpNow).toHaveBeenCalledTimes(1),
    );
    mockSnapshot = { ...mockSnapshot, running: true };
    await rerender(<SettingsBackupRoute />);
    expect(screen.getByTestId(buttonID)).toBe(button);
    if (startsWithRetry)
      expect(screen.getByTestId('backup-action-openSettings')).toBeDisabled();
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleName(t('backup.backingUp'));
    expect(progress(buttonID)).toBeOnTheScreen();
    await fireEvent.press(button);
    expect(mockController.backUpNow).toHaveBeenCalledTimes(1);
    expect(announce).not.toHaveBeenCalled();
    mockSnapshot = {
      ...mockSnapshot,
      running: false,
      status: status({
        lastSuccessAt: startsWithRetry ? NOW : lastSuccessAt,
        ...(!startsWithRetry && failedStatus),
      }),
    };
    await rerender(<SettingsBackupRoute />);
    expect(button).toBeDisabled();
    expect(announce).not.toHaveBeenCalled();
    await act(async () => {
      run.settle(startsWithRetry ? committedRun : failure);
    });
    expect(screen.getByTestId(settledID)).toBe(button);
    expect(button).toBeEnabled();
    expect(progress(settledID)).toBeNull();
    const key = startsWithRetry
      ? 'backup.done.announce'
      : 'backup.state.quotaExceeded.title';
    expect(announce.mock.calls).toEqual([[t(key)]]);
    expect(enabledWhenAnnounced).toEqual([true]);
  },
);

test('a settings link that fails reads its error once', async () => {
  const announce = jest
    .spyOn(AccessibilityInfo, 'announceForAccessibility')
    .mockImplementation(() => undefined);
  jest.spyOn(Linking, 'openSettings').mockRejectedValue(new Error('denied'));
  mockSnapshot = {
    ...mockSnapshot,
    status: status({ lastErrorCode: 'quotaExceeded', lastAttemptAt: NOW }),
  };
  await openBackup();
  await fireEvent.press(screen.getByTestId('backup-action-openSettings'));
  await screen.findByTestId('backup-open-system-settings-error');
  expect(announce).toHaveBeenCalledTimes(1);
  expect(announce).toHaveBeenCalledWith(t('settings.openSystemSettingsError'));
});

test('a changed account is adopted only after the confirm', async () => {
  mockSnapshot = {
    ...mockSnapshot,
    status: status({
      lastSuccessAt: NOW - 60_000,
      lastErrorCode: 'accountChanged',
      lastErrorAutomatic: true,
      lastAttemptAt: NOW,
    }),
  };
  await openBackup();
  // The toggle follows what runs: nothing backs up automatically now.
  expect(
    screen.getByTestId('settings-backup-auto-switch').props.accessibilityState
      ?.checked,
  ).toBe(false);
  const alert = answerAlert('default');
  await fireEvent.press(screen.getByTestId('backup-action-enableAutoBackup'));
  await waitFor(() =>
    expect(mockController.backUpNow).toHaveBeenCalledWith({
      allowsCellularAccess: false,
      adoptAccount: true,
    }),
  );
  const buttons = alert.mock.calls[0][2] ?? [];
  expect(buttons.map(button => [button.text, button.style])).toEqual([
    [t('backup.adoptAccount.cancel'), 'cancel'],
    [t('backup.adoptAccount.confirm'), 'default'],
  ]);
  expect(mockController.setAutoBackup).toHaveBeenCalledWith(true);
});
test('an unsupported build still warns that deleting the app removes local data', async () => {
  mockSnapshot = {
    status: undefined,
    unavailableInBuild: true,
    running: false,
    pending: false,
  };
  await openBackup();
  expect(screen.getByTestId('settings-backup-state-title')).toHaveTextContent(
    t('backup.state.unavailableInBuild.title'),
  );
  expect(screen.queryByTestId('settings-backup-auto-switch')).toBeNull();
  expect(screen.queryByTestId('settings-backup-notes')).toBeNull();
  expect(screen.queryByTestId('backup-action-backupNow')).toBeNull();
  expect(screen.getByText(/기록과 녹음이 지워져요/u)).toBeVisible();
});
