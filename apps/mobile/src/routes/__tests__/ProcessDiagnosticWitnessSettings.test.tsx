import '../../../test-support/mocks/navigationLeaveRegistration';
import '../../../test-support/mocks/focusedRoute';
import '../../../test-support/mocks/hiddenSymbols';
import { mockNativeModulePerTest } from '../../../test-support/installNativeModule';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { markProcessDiagnosticBridge } from '../../providers/processDiagnosticWitness';
import { SettingsRoute } from '../SettingsRoute';
import { settingsRouteResolverOptions } from '../testSupport/settingsRouteTestSupport';

const setDiagnostics = mockNativeModulePerTest('OrotProviderDiagnostics');

const section = 'settings-process-diagnostic-witness';
const readAction = 'settings-read-process-diagnostic-witness';

function openSettings() {
  return render(
    <SettingsRoute
      selectedProvider="Cached provider label"
      selectedAiResolverOptions={settingsRouteResolverOptions()}
      onOpenProviderSettings={jest.fn()}
      onOpenAccounts={jest.fn()}
      onOpenPrivacy={jest.fn()}
      onOpenMemory={jest.fn()}
      onOpenDisplayMode={() => {}}
      onOpenNotifications={jest.fn()}
      onOpenPrivacyConsent={jest.fn()}
    />,
  );
}

test('a normal launch renders no diagnostic UI and submits no handshake or snapshot request', async () => {
  const report = jest.fn();
  const readProcessWitness = jest.fn();
  setDiagnostics({
    enabled: false,
    report,
    readProcessWitness,
  });
  markProcessDiagnosticBridge();
  await openSettings();
  expect(screen.getByTestId('settings-app-info')).toBeVisible();
  expect(screen.queryByTestId(section)).toBeNull();
  expect(report).not.toHaveBeenCalled();
  expect(readProcessWitness).not.toHaveBeenCalled();
});

test('diagnostic launch exposes fixed receipts only after an explicit read', async () => {
  const report = jest.fn();
  const readProcessWitness = jest
    .fn()
    .mockResolvedValueOnce({ launch: true, bridge: false, receipts: [] })
    .mockResolvedValueOnce({
      launch: true,
      bridge: true,
      receipts: [
        'workout native bridgeReceived',
        'workout native available',
        'workout native bridgeReceived',
        'records recent_records_source_read failed',
        'workout native overviewBridgeReceived',
      ],
    });
  setDiagnostics({
    enabled: true,
    report,
    readProcessWitness,
  });
  markProcessDiagnosticBridge();
  expect(report).toHaveBeenCalledWith(
    'pipeline',
    'rn_bridge_attached',
    'completed',
  );
  await openSettings();
  expect(screen.getByTestId(section)).toBeVisible();
  expect(readProcessWitness).not.toHaveBeenCalled();

  await fireEvent.press(screen.getByTestId(readAction));
  expect(await screen.findByText('앱 시작 확인')).toBeVisible();
  expect(screen.getByText('JS 연결 확인 안 됨')).toBeVisible();
  await fireEvent.press(screen.getByTestId(readAction));
  expect(await screen.findByText('JS 연결 확인')).toBeVisible();
  expect(screen.getByText('workout native available')).toBeVisible();
  expect(
    screen.getByTestId('settings-process-diagnostic-receipt-0'),
  ).toHaveTextContent('workout native bridgeReceived');
  expect(
    screen.getByTestId('settings-process-diagnostic-receipt-2'),
  ).toHaveTextContent('workout native bridgeReceived');
  expect(
    screen.getByText('records recent_records_source_read failed'),
  ).toBeVisible();
  expect(
    screen.getByText('workout native overviewBridgeReceived'),
  ).toBeVisible();
  expect(readProcessWitness).toHaveBeenCalledTimes(2);
});

test.each(['unrecognized', 'oversized', 'rejected'])(
  'fails closed for a %s snapshot without displaying raw bridge details',
  async failure => {
    const readProcessWitness = jest.fn(async () => {
      if (failure === 'rejected') throw new Error('private exception');
      return {
        launch: true,
        bridge: true,
        receipts:
          failure === 'oversized'
            ? Array(33).fill('workout native available')
            : ['records recent_records_source_read 88 BPM'],
      };
    });
    setDiagnostics({
      enabled: true,
      readProcessWitness,
    });
    await openSettings();
    await fireEvent.press(screen.getByTestId(readAction));
    expect(
      await screen.findByText('진단 상태를 확인할 수 없어요.'),
    ).toBeVisible();
    expect(
      screen.queryByText(/88 BPM|private exception|workout native/),
    ).toBeNull();
  },
);
