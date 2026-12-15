import '../src/routes/testSupport/activeSettingsSyncProtection';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState, Alert } from 'react-native';
import type { ComponentProps } from 'react';
import App from '../App';
import { saveLocalHealthKitAutoSyncSelection } from '../src/healthkit/autoSyncLocal';
import { createAppointmentStore } from '../test-helpers/appointmentStore';

jest.mock('../src/healthkit/autoSyncLocal', () => ({
  saveLocalHealthKitAutoSyncSelection: jest.fn(async () => ({
    status: 'complete',
    attemptedFeatures: [],
  })),
  loadLocalHealthKitAutoSyncSelection: jest.fn(async () => []),
  loadLocalHealthKitAutoSyncStatus: jest.fn(async () => null),
  syncLocalPreviouslyRequestedHealthKit: jest.fn(async () => ({
    status: 'skipped',
    attemptedFeatures: [],
  })),
}));
jest.mock('../src/backup/backupSupport', () => ({
  prepareBackupSupport: jest.fn(async () => 'ready'),
}));
jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

afterEach(() => jest.restoreAllMocks());

async function renderApp(props: ComponentProps<typeof App> = {}) {
  const store = createAppointmentStore();
  await render(
    <App
      loadAppointments={async () => store.repository}
      loadRecordings={async () => []}
      {...props}
    />,
  );
}

async function openRecords() {
  await fireEvent.press(screen.getByTestId('navigation-tab-records'));
  await waitFor(() => expect(screen.getByTestId('records-title')).toBeTruthy());
}

async function openSettings() {
  await fireEvent.press(screen.getByTestId('navigation-tab-settings'));
  await waitFor(() =>
    expect(screen.getByTestId('settings-title')).toBeTruthy(),
  );
}

// Recording and Settings routes publish leave permission after their state is ready.
async function waitForNavigationBackEnabled() {
  await waitFor(() =>
    expect(screen.getByTestId('navigation-back')).toBeEnabled(),
  );
}

beforeEach(() => {
  AppState.currentState = 'active';
});
afterEach(() => {
  AppState.currentState = 'unknown';
});
test('routes recording from Records through the shared back button', async () => {
  await renderApp();

  await openRecords();
  await fireEvent.press(screen.getByTestId('records-open-saved-recordings'));
  await fireEvent.press(await screen.findByTestId('saved-recordings-new'));
  expect(await screen.findByRole('header', { name: '상담 녹음' })).toBeTruthy();
  expect(screen.getByTestId('navigation-back')).toBeTruthy();
  expect(screen.queryByTestId('recording-back')).toBeNull();
  await waitForNavigationBackEnabled();
  await fireEvent.press(screen.getByTestId('navigation-back'));
  expect(await screen.findByTestId('recording-library-panel')).toBeTruthy();
  await fireEvent.press(screen.getByTestId('navigation-back'));
  await waitFor(() => expect(screen.getByTestId('records-title')).toBeTruthy());
});

test('committed category choices need no unsaved confirmation on shared Back', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  await renderApp();
  await openSettings();
  await fireEvent.press(
    screen.getByTestId('settings-open-permissions-and-sync'),
  );
  const steps = await screen.findByTestId('health-data-feature-steps');
  await waitFor(() => expect(steps).toBeEnabled());
  await fireEvent.press(steps);
  await waitFor(() => expect(steps).toBeChecked());
  await waitForNavigationBackEnabled();
  await fireEvent.press(screen.getByTestId('navigation-back'));
  expect(await screen.findByTestId('settings-title')).toBeTruthy();
  expect(alert).not.toHaveBeenCalled();
});

test('routes imported health records through the shared back action', async () => {
  await renderApp();

  await openRecords();
  await fireEvent.press(screen.getByTestId('records-open-health-library'));
  expect(await screen.findByTestId('health-records-title')).toBeTruthy();
  expect(screen.getByTestId('navigation-back')).toBeTruthy();
  expect(screen.queryByTestId('health-records-back')).toBeNull();
  await waitForNavigationBackEnabled();
  await fireEvent.press(screen.getByTestId('navigation-back'));
  await waitFor(() => expect(screen.getByTestId('records-title')).toBeTruthy());
});

test.each([[[]], [['steps']]] as const)(
  'leaves once after committed auto-sync selection (%j), while permission or refresh is still pending',
  async saved => {
    const load = jest.requireMock('../src/healthkit/autoSyncLocal')
      .loadLocalHealthKitAutoSyncSelection as jest.Mock;
    load.mockResolvedValueOnce(saved);
    let finish!: (value: { status: 'complete'; attemptedFeatures: [] }) => void;
    const pending = new Promise<{ status: 'complete'; attemptedFeatures: [] }>(
      resolve => {
        finish = resolve;
      },
    );
    const persist = jest.fn();
    jest
      .mocked(saveLocalHealthKitAutoSyncSelection)
      .mockImplementationOnce((async (
        features: readonly string[],
        committed?: () => void,
      ) => {
        persist(features);
        committed?.();
        return pending;
      }) as typeof saveLocalHealthKitAutoSyncSelection);
    await renderApp();
    await openSettings();
    await fireEvent.press(
      screen.getByTestId('settings-open-permissions-and-sync'),
    );
    const steps = await screen.findByTestId('health-data-feature-steps');
    await waitFor(() => expect(steps).toBeEnabled());
    await fireEvent.press(steps);
    expect(persist).toHaveBeenCalledWith(saved.length ? [] : ['steps']);
    expect(screen.getByTestId('navigation-back')).toBeEnabled();

    await fireEvent.press(screen.getByTestId('navigation-back'));
    expect(await screen.findByTestId('settings-title')).toBeTruthy();
    await act(async () =>
      finish({ status: 'complete', attemptedFeatures: [] }),
    );
    expect(
      screen.queryByTestId('settings-permissions-and-sync-title'),
    ).toBeNull();
    expect(screen.queryByTestId('navigation-back')).toBeNull();
    expect(persist).toHaveBeenCalledTimes(1);
  },
);
