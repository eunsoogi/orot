import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Alert, Dimensions, StyleSheet, View } from 'react-native';
import { appContentLayoutOwner } from '../../navigation/appContentLayoutPolicy';
import { NavigationRouteAdapter } from '../../navigation/NavigationRouteAdapter';
import { createNavigationController } from '../../navigation/navigationController';
import type { NavigationGeometryPayload } from '../../navigation/navigationGeometry';
import { t } from '../../i18n';
import type { AppRouteContentProps } from '../AppProps';
import { AppRouteContent } from '../AppRouteContent';
import type { AppNavigationRoute } from '../appNavigationRoute';
import {
  initialICloudBackupStatus,
  type ICloudBackupStatus,
} from '../../backup/iCloudBackupStatus';
import type { ICloudBackupSnapshot } from '../../backup/iCloudBackupController';

const mockController = {
  conditions: jest.fn(),
  backUpNow: jest.fn(),
  setAutoBackup: jest.fn(),
  acknowledgeIntro: jest.fn(),
};
let mockSnapshot: ICloudBackupSnapshot;
jest.mock('../../backup/useICloudBackup', () => ({
  iCloudBackupController: () => mockController,
  useICloudBackupSnapshot: () => mockSnapshot,
}));

const measurableView = View as unknown as {
  prototype: {
    measureInWindow: (
      callback: (x: number, y: number, width: number, height: number) => void,
    ) => void;
  };
};
jest
  .spyOn(measurableView.prototype, 'measureInWindow')
  .mockImplementation(() => {});

jest.mock('react-native-safe-area-context', () => {
  const React = require('react') as typeof import('react');
  return {
    SafeAreaInsetsContext: React.createContext({
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
    }),
    useSafeAreaInsets: () => ({ top: 0, left: 0, right: 0, bottom: 0 }),
    SafeAreaProvider: ({ children }: { children?: ReactNode }) =>
      React.createElement(React.Fragment, null, children),
    SafeAreaView: ({ children }: { children?: ReactNode }) =>
      React.createElement(React.Fragment, null, children),
  };
});

const originalWindow = Dimensions.get('window');
const originalScreen = Dimensions.get('screen');
const viewport = (width: number, fontScale = 1) => ({
  ...originalWindow,
  width,
  height: 600,
  scale: 1,
  fontScale,
});

const NOW = new Date(2026, 11, 9, 14, 2).getTime();

const status = (change: Partial<ICloudBackupStatus> = {}) => ({
  ...initialICloudBackupStatus,
  introAcknowledged: true,
  ...change,
});

beforeEach(() => {
  Dimensions.set({ window: viewport(390), screen: viewport(390) });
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
  mockController.acknowledgeIntro.mockReset();
});

afterEach(() => {
  Dimensions.set({ window: originalWindow, screen: originalScreen });
  jest.restoreAllMocks();
});

function geometry(
  width: number,
  divider?: { readonly x: number; readonly width: number },
): NavigationGeometryPayload {
  return {
    windowBounds: { x: 0, y: 0, width, height: 600 },
    safeAreaInsets: { top: 0, right: 0, bottom: 0, left: 0 },
    reservedRegionsSupported: divider !== undefined,
    reservedRegions: divider
      ? [
          {
            id: 'duo-division',
            kind: 'division',
            frame: { x: divider.x, y: 0, width: divider.width, height: 600 },
            margins: { top: 0, right: 0, bottom: 0, left: 0 },
            isActive: true,
          },
        ]
      : [],
  };
}

const contentProps: Omit<AppRouteContentProps, 'actions'> = {
  activeTab: 'settings',
  appointmentRepository: null,
  appointmentState: 'ready',
  nextAppointment: null,
  recordings: [],
  recordingState: 'ready',
  refreshAppointments: jest.fn(async () => {}),
  refreshRecordings: jest.fn(async () => {}),
  // These inert adapters are outside the Settings Backup route exercised here.
  calendarBridge: {} as AppRouteContentProps['calendarBridge'],
  calendarSync: {} as AppRouteContentProps['calendarSync'],
  selectedProvider: 'Apple Intelligence',
  onProviderSelectionCommitted: jest.fn(),
  openProviderSettings: jest.fn(),
  openVisitQuestions: jest.fn(),
  openDiseaseHypotheses: jest.fn(),
  openExternalEvidence: jest.fn(),
  openRecording: jest.fn(),
  loadHealthObservations:
    jest.fn() as unknown as AppRouteContentProps['loadHealthObservations'],
  loadHealthRecordMedications:
    jest.fn() as unknown as AppRouteContentProps['loadHealthRecordMedications'],
  healthRecordDetailSelection: null,
  onHealthRecordDetailSelectionChange: jest.fn(),
};

function renderSettings() {
  const controller = createNavigationController<AppNavigationRoute>('root');
  const rootTabs = { activeTab: 'settings' as const, onSelect: jest.fn() };
  const element = () => (
    <NavigationRouteAdapter
      contentLayoutOwner={appContentLayoutOwner}
      controller={controller}
      rootTabs={route => (route.name === 'root' ? rootTabs : undefined)}
    >
      {actions => <AppRouteContent {...contentProps} actions={actions} />}
    </NavigationRouteAdapter>
  );
  return { controller, element };
}

async function openBackup() {
  const app = renderSettings();
  const rendered = await render(app.element());
  await fireEvent.press(screen.getByTestId('settings-open-backup'));
  await screen.findByTestId('settings-backup-title');
  return { ...app, ...rendered };
}

/** Answers the next alert with the button that has the given style. */
function answerAlert(style: 'cancel' | 'default') {
  return jest.spyOn(Alert, 'alert').mockImplementation((...args) => {
    const buttons = args[2] ?? [];
    buttons.find(button => button.style === style)?.onPress?.();
  });
}

test('backup route opens from Settings, reflows by usable region and returns', async () => {
  const { controller } = await openBackup();
  await waitFor(() =>
    expect(controller.getSnapshot().currentRoute.name).toBe('settings-backup'),
  );
  expect(screen.getByTestId('settings-backup-state-title')).toHaveTextContent(
    t('backup.state.success.title'),
  );
  expect(screen.getByTestId('settings-backup-state-body')).toHaveTextContent(
    '마지막 백업: 오늘 14:01',
  );
  expect(screen.getByTestId('settings-backup-auto-switch')).toBeTruthy();
  expect(screen.getByTestId('settings-backup-notes')).toBeTruthy();
  expect(screen.queryByTestId('settings-backup-intro')).toBeNull();

  const sensor = screen.getByTestId('navigation-window-geometry-sensor');
  const direction = () =>
    StyleSheet.flatten(screen.getByTestId('settings-backup-layout').props.style)
      ?.flexDirection;
  for (const [width, fontScale, divider] of [
    [900, 1, { x: 445, width: 10 }],
    [620, 1, { x: 305, width: 10 }],
    [900, 1.5, undefined],
  ] as const) {
    await act(async () => {
      Dimensions.set({
        window: viewport(width, fontScale),
        screen: viewport(width, fontScale),
      });
      await fireEvent(sensor, 'geometryChange', {
        nativeEvent: geometry(width, divider),
      });
    });
    expect(direction()).toBe('column');
    expect(screen.getByTestId('backup-action-backupNow')).toBeTruthy();
  }

  await waitFor(() =>
    expect(screen.getByTestId('navigation-back')).toBeEnabled(),
  );
  await fireEvent.press(screen.getByTestId('navigation-back'));
  await screen.findByTestId('settings-title');
  expect(controller.getSnapshot().currentRoute.name).toBe('root');
});

test('status card reads as one element without symbols', async () => {
  mockSnapshot = { ...mockSnapshot, pending: true };
  await openBackup();
  const label = screen.getByLabelText(
    '백업 상태, 백업할 변경 사항이 있어요, Wi-Fi에 연결되면 자동으로 백업해요. 마지막 백업: 오늘 14:01',
  );
  expect(label).toBeTruthy();
});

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
  expect(screen.queryByTestId('settings-backup-attention')).toBeNull();
});

test('Settings marks a cause that needs the person with text, not color', async () => {
  mockSnapshot = {
    ...mockSnapshot,
    status: status({ lastErrorCode: 'quotaExceeded', lastAttemptAt: NOW }),
  };
  await render(renderSettings().element());
  expect(screen.getByTestId('settings-backup-attention')).toHaveTextContent(
    t('backup.badge.needsAttention'),
  );
  expect(screen.getByLabelText(t('backup.badge.a11y'))).toBeTruthy();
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

test('a build without iCloud backup hides actions and fixed copy', async () => {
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
});
