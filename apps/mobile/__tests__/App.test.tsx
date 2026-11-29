import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import type { AppointmentRepository } from '@orot/storage';
import { AppState } from 'react-native';
import type { ComponentProps } from 'react';
import App from '../App';
import { mapBloodPressureCorrelation } from '../src/healthkit/bloodPressure/mapper';
import { correlationAt } from '../src/healthkit/bloodPressure/testSupport';
import type { CalendarBridge } from '../src/calendar/types';
import {
  configureLocalHealthKitAutoSync,
  syncLocalPreviouslyRequestedHealthKit,
} from '../src/healthkit/autoSyncLocal';
import { createAppointmentStore } from '../test-helpers/appointmentStore';

jest.mock('../src/healthkit/autoSyncLocal', () => ({
  configureLocalHealthKitAutoSync: jest.fn(
    async (features: readonly string[]) => ({
      status: 'complete',
      attemptedFeatures: features,
    }),
  ),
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

function createCalendarBridge(): CalendarBridge {
  return {
    listUpcomingEvents: jest.fn(async () => ({
      access: 'fullAccess' as const,
      events: [],
    })),
    requestAccessAndListUpcomingEvents: jest.fn(async () => ({
      access: 'fullAccess' as const,
      events: [],
    })),
    findEvent: jest.fn(async () => ({
      access: 'fullAccess' as const,
      event: null,
    })),
    addEventStoreListener: jest.fn(() => ({ remove: jest.fn() })),
  };
}

async function renderApp(props: ComponentProps<typeof App> = {}) {
  const fallbackStore = createAppointmentStore();
  await render(
    <App
      loadAppointments={async () => fallbackStore.repository}
      loadRecordings={async () => []}
      {...props}
    />,
  );
}

async function selectTab(tab: string) {
  if (tab === 'schedule') {
    await selectTab('records');
    await fireEvent.press(screen.getByTestId('records-open-schedule'));
    return;
  }
  await fireEvent.press(screen.getByTestId(`navigation-tab-${tab}`));
  await waitFor(() =>
    expect(screen.getByTestId(`navigation-tab-${tab}`)).toBeVisible(),
  );
}

beforeEach(() => {
  jest.clearAllMocks();
});

test('keeps Home compact and groups calendar and appointment management under the Records schedule destination', async () => {
  const store = createAppointmentStore();
  const bridge = createCalendarBridge();
  const loadAppointments = jest.fn(async () => store.repository);
  await renderApp({ loadAppointments, calendarBridge: bridge });

  expect(screen.getByTestId('rag-conversation-screen')).toBeTruthy();
  await selectTab('overview');
  expect(screen.getByTestId('overview-title')).toHaveTextContent('한눈에');
  // Home's own adaptive panels need the full usable lane to choose their columns.
  expect(screen.getByTestId('overview-overview-sections')).toBeTruthy();
  expect(screen.queryByTestId('navigation-route-columns-route-1')).toBeNull();
  expect(screen.queryByText('오늘도 나를 위한 기록')).toBeNull();
  expect(screen.queryByTestId('ai-feature-visit-questions')).toBeNull();
  expect(screen.queryByTestId('settings-open-provider')).toBeNull();
  expect(
    screen.getByTestId('navigation-tab-overview').props.accessibilityState,
  ).toEqual(expect.objectContaining({ selected: true }));
  await waitFor(() => expect(loadAppointments).toHaveBeenCalledTimes(1));

  await selectTab('records');
  await fireEvent.press(screen.getByTestId('records-open-schedule'));
  expect(screen.queryByTestId('records-section-tabs')).toBeNull();
  expect(screen.getByTestId('navigation-back')).toBeTruthy();
  expect(screen.queryByTestId('navigation-route-columns-route-1')).toBeNull();
  expect(screen.getByTestId('calendar-title')).toHaveTextContent('일정');
  expect(screen.queryByTestId('calendar-connect')).toBeNull();
  expect(screen.getByTestId('schedule-open-appointments')).toBeTruthy();
  expect(screen.getByTestId('open-medical-appointments')).toHaveTextContent(
    /일정 분류/,
  );
  expect(bridge.requestAccessAndListUpcomingEvents).not.toHaveBeenCalled();

  await fireEvent.press(screen.getByTestId('schedule-open-appointments'));
  expect(screen.getByRole('header', { name: '예약' })).toBeTruthy();
  expect(screen.queryByTestId('navigation-tab-schedule')).toBeNull();
  await fireEvent.press(screen.getByTestId('navigation-back'));
  expect(screen.getByTestId('calendar-title')).toHaveTextContent('일정');
  await fireEvent.press(screen.getByTestId('navigation-back'));
  expect(screen.getByTestId('records-title')).toBeVisible();
});

test('opens directly in one Overview tab with a retained composer and a dedicated history route', async () => {
  const originalPhase = AppState.currentState;
  AppState.currentState = 'active';
  try {
    await renderApp();
    expect(screen.getByTestId('overview-overview-sections')).toBeVisible();
    expect(screen.queryByTestId('navigation-tab-conversation')).toBeNull();
    expect(
      screen.getByTestId('overview-artifact-daily-report-create'),
    ).toBeVisible();
    expect(
      screen.getByTestId('overview-artifact-visit-questions-create'),
    ).toBeVisible();
    expect(screen.queryByTestId('overview-prepare-visit')).toBeNull();
    expect(screen.getByTestId('overview-create-possibility')).toBeVisible();
    expect(
      screen.getByTestId('overview-artifact-health-summary-create'),
    ).toBeVisible();

    const input = screen.getByTestId('rag-conversation-input');
    await fireEvent.changeText(input, 'Synthetic unsent dashboard draft');
    await selectTab('records');
    expect(screen.getByTestId('records-title')).toBeVisible();
    await selectTab('overview');
    expect(screen.getByTestId('rag-conversation-input')).toHaveProp(
      'value',
      'Synthetic unsent dashboard draft',
    );

    await fireEvent.press(screen.getByTestId('conversation-composer-history'));
    expect(
      await screen.findByTestId('conversation-history-page'),
    ).toBeVisible();
    await fireEvent.press(screen.getByTestId('navigation-back'));
    expect(
      await screen.findByTestId('overview-overview-sections'),
    ).toBeVisible();
    expect(screen.getByTestId('rag-conversation-input')).toHaveProp(
      'value',
      'Synthetic unsent dashboard draft',
    );
  } finally {
    AppState.currentState = originalPhase;
  }
});

test('refreshes authorized Calendar events at app startup without requesting access', async () => {
  const bridge = createCalendarBridge();
  await renderApp({ calendarBridge: bridge });

  await waitFor(() =>
    expect(bridge.listUpcomingEvents).toHaveBeenCalledTimes(1),
  );
  expect(bridge.requestAccessAndListUpcomingEvents).not.toHaveBeenCalled();
});

test('opens provider settings from Settings and returns there on Back', async () => {
  await renderApp();

  await selectTab('settings');
  expect(screen.getByTestId('settings-title')).toBeTruthy();
  await fireEvent.press(screen.getByTestId('settings-open-provider'));

  expect(
    await screen.findByRole('header', { name: 'AI 제공자와 모델' }),
  ).toBeTruthy();
  expect(screen.getByTestId('settings-provider-screen')).toBeTruthy();
  expect(screen.queryByTestId('chatgpt-account-action')).toBeNull();
  await fireEvent.press(screen.getByTestId('navigation-back'));
  await waitFor(() =>
    expect(screen.getByTestId('settings-title')).toBeTruthy(),
  );
  expect(screen.getByTestId('navigation-tab-settings')).toBeVisible();
});

test('keeps consent-gated recording reachable from Records', async () => {
  await renderApp();
  await selectTab('records');
  expect(screen.getByTestId('records-title')).toBeTruthy();
  await fireEvent.press(screen.getByTestId('records-open-saved-recordings'));
  await fireEvent.press(await screen.findByTestId('saved-recordings-new'));
  expect(await screen.findByRole('header', { name: '상담 녹음' })).toBeTruthy();
  expect(screen.getByTestId('navigation-keyboard-avoiding-root')).toBeVisible();
  expect(screen.getByTestId('navigation-back')).toBeVisible();
  expect(screen.queryByTestId('recording-back')).toBeNull();
  expect(screen.getByRole('checkbox')).toBeVisible();
  expect(screen.getByTestId('recording-microphone-control')).toBeDisabled();
  await fireEvent.press(screen.getByTestId('navigation-back'));
  expect(await screen.findByTestId('recording-library-panel')).toBeTruthy();
  await fireEvent.press(screen.getByTestId('navigation-back'));
  await waitFor(() => expect(screen.getByTestId('records-title')).toBeTruthy());
});

test('recovers the Schedule subtab after appointment storage needs a retry', async () => {
  const store = createAppointmentStore();
  const loadAppointments = jest
    .fn<Promise<AppointmentRepository>, []>()
    .mockRejectedValueOnce(new Error('storage unavailable'))
    .mockResolvedValueOnce(store.repository);
  await renderApp({ loadAppointments, calendarBridge: createCalendarBridge() });

  await selectTab('schedule');
  expect(await screen.findByTestId('schedule-retry')).toBeTruthy();
  await fireEvent.press(screen.getByTestId('schedule-retry'));
  await screen.findByTestId('schedule-continuous-calendar');
  expect(screen.queryByTestId('schedule-retry')).toBeNull();
  expect(screen.queryByTestId('calendar-connect')).toBeNull();
  expect(loadAppointments).toHaveBeenCalledTimes(2);
});

test('keeps health sync setup in Settings and removes manual imports from Records', async () => {
  await renderApp();
  await waitFor(() =>
    expect(syncLocalPreviouslyRequestedHealthKit).toHaveBeenCalledTimes(1),
  );
  await selectTab('records');
  expect(screen.queryByTestId('records-new-recording')).toBeNull();
  expect(screen.getByTestId('records-open-saved-recordings')).toBeTruthy();
  expect(screen.getByTestId('records-open-health-library')).toBeTruthy();
  expect(screen.queryByTestId('records-health-import')).toBeNull();
  expect(screen.queryByTestId('records-open-common-observations')).toBeNull();
  expect(screen.queryByTestId('records-open-blood-pressure')).toBeNull();
  await selectTab('settings');
  await fireEvent.press(screen.getByTestId('settings-open-health-data'));
  expect(await screen.findByTestId('health-data-title')).toBeTruthy();
  expect(configureLocalHealthKitAutoSync).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByTestId('health-data-feature-medications'));
  await fireEvent.press(
    screen.getByTestId('health-data-feature-bloodPressure'),
  );
  await fireEvent.press(screen.getByTestId('health-data-save'));

  await waitFor(() =>
    expect(
      jest.mocked(configureLocalHealthKitAutoSync).mock.calls[0]?.[0],
    ).toEqual(['medications', 'bloodPressure']),
  );
  expect(await screen.findByTestId('health-data-status')).toHaveTextContent(
    '자동 동기화 설정을 저장했어요.',
  );
});

test('opens the chart overview and navigates to its period-filtered pressure rows', async () => {
  const timestamp = new Date().toISOString();
  const observations = mapBloodPressureCorrelation(
    correlationAt('app-health-records', timestamp),
    timestamp,
  ).observations;
  await renderApp({ loadHealthObservations: async () => observations });

  await selectTab('records');
  await fireEvent.press(screen.getByTestId('records-open-health-library'));
  expect(
    await screen.findByTestId('health-record-chart-blood_pressure'),
  ).toBeTruthy();
  await fireEvent.press(
    screen.getByTestId('health-record-open-detail-blood_pressure'),
  );
  expect(
    await screen.findByTestId('health-records-detail-title'),
  ).toHaveTextContent('혈압 기록 상세');
  expect(
    screen.getByTestId('health-record-row-0-systolic').props.accessibilityLabel,
  ).toBe('수축기 120 mmHg');
  expect(
    screen.getByTestId('health-record-row-0-diastolic').props
      .accessibilityLabel,
  ).toBe('이완기 80 mmHg');
});
