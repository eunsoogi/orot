import { render, screen, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import App from '../App';
import { AppRuntimeActivation } from '../src/appEntry/AppRuntimeActivation';
import { prepareBackupSupport } from '../src/backup/backupSupport';
import { observeForegroundWorkoutChanges } from '../src/healthkit/foregroundWorkoutObservation';
import { syncLocalPreviouslyRequestedHealthKit } from '../src/healthkit/autoSyncLocal';
import { createConversationSessions } from '../src/ragConversation/conversationSessions';
import { subscribeRecapRetry } from '../src/transcription/recapUpdates';
import { createAppointmentStore } from '../test-helpers/appointmentStore';

jest.mock('../src/healthkit/autoSyncLocal', () => ({
  syncLocalPreviouslyRequestedHealthKit: jest.fn(async () => ({
    status: 'skipped',
    attemptedFeatures: [],
  })),
}));
jest.mock('../src/healthkit/foregroundWorkoutObservation', () => ({
  observeForegroundWorkoutChanges: jest.fn(() => () => {}),
}));
jest.mock('../src/backup/backupSupport', () => ({
  prepareBackupSupport: jest.fn(async () => 'ready'),
}));
jest.mock('../src/ragConversation/conversationSessions', () => {
  const actual = jest.requireActual(
    '../src/ragConversation/conversationSessions',
  );
  return {
    ...actual,
    createConversationSessions: jest.fn(actual.createConversationSessions),
  };
});
jest.mock('../src/transcription/recapUpdates', () => ({
  ...jest.requireActual('../src/transcription/recapUpdates'),
  subscribeRecapRetry: jest.fn(() => () => {}),
}));
jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

test('the real Overview reads its saved visit before auxiliary launch work is admitted', async () => {
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  try {
    const now = new Date();
    const store = createAppointmentStore([
      {
        id: 'startup-local-visit',
        effectiveAt: new Date(now.getTime() + 86_400_000).toISOString(),
        recordedAt: now.toISOString(),
        ingestedAt: now.toISOString(),
        provenance: { origin: 'user_reported', sourceRecordIds: [] },
        reviewState: { status: 'unreviewed' },
        status: 'scheduled',
        clinicLabel: '시작 진료',
      },
    ]);
    const calendarBridge = {
      requestAccessAndListUpcomingEvents: jest.fn(),
      findEvent: jest.fn(),
      listUpcomingEvents: jest.fn(async () => ({
        access: 'fullAccess' as const,
        events: [],
      })),
      addEventStoreListener: jest.fn(() => ({ remove: jest.fn() })),
    };
    const loadAppointments = jest.fn(async () => store.repository);
    const loadRecordings = jest.fn(async () => []);
    const ragRunner = jest.fn();
    const providerLoad = jest.fn(async () => null);
    const serviceDependencies = {
      ragRunner,
      selectedAi: {
        selectionStore: {
          load: providerLoad,
          save: jest.fn(),
          clear: jest.fn(),
        },
      },
    };
    const view = (active: boolean) => (
      <AppRuntimeActivation.Provider value={active}>
        <App
          loadAppointments={loadAppointments}
          loadRecordings={loadRecordings}
          calendarBridge={calendarBridge}
          aiFeatureServiceDependencies={serviceDependencies}
        />
      </AppRuntimeActivation.Provider>
    );
    const app = await render(view(false));
    expect(await screen.findByText('시작 진료')).toBeVisible();
    expect(syncLocalPreviouslyRequestedHealthKit).not.toHaveBeenCalled();
    expect(observeForegroundWorkoutChanges).not.toHaveBeenCalled();
    expect(prepareBackupSupport).not.toHaveBeenCalled();
    expect(subscribeRecapRetry).not.toHaveBeenCalled();
    expect(calendarBridge.addEventStoreListener).not.toHaveBeenCalled();
    expect(calendarBridge.listUpcomingEvents).not.toHaveBeenCalled();
    expect(ragRunner).not.toHaveBeenCalled();
    expect(providerLoad).not.toHaveBeenCalled();
    const readsBefore = store.list.mock.calls.length;
    const storesBefore = jest.mocked(createConversationSessions).mock.calls
      .length;
    expect(storesBefore).toBeGreaterThan(0);

    await app.rerender(view(true));
    await waitFor(() =>
      expect(calendarBridge.listUpcomingEvents).toHaveBeenCalledTimes(1),
    );
    expect(syncLocalPreviouslyRequestedHealthKit).toHaveBeenCalledTimes(1);
    expect(observeForegroundWorkoutChanges).toHaveBeenCalledTimes(1);
    expect(prepareBackupSupport).toHaveBeenCalledTimes(1);
    expect(subscribeRecapRetry).toHaveBeenCalledTimes(1);
    expect(calendarBridge.addEventStoreListener).toHaveBeenCalledTimes(1);
    expect(
      calendarBridge.requestAccessAndListUpcomingEvents,
    ).not.toHaveBeenCalled();
    expect(ragRunner).not.toHaveBeenCalled();
    expect(screen.getByText('시작 진료')).toBeVisible();

    await app.rerender(view(true));
    expect(store.list).toHaveBeenCalledTimes(readsBefore);
    expect(createConversationSessions).toHaveBeenCalledTimes(storesBefore);
    expect(calendarBridge.addEventStoreListener).toHaveBeenCalledTimes(1);
    expect(syncLocalPreviouslyRequestedHealthKit).toHaveBeenCalledTimes(1);
    expect(prepareBackupSupport).toHaveBeenCalledTimes(1);
    await app.unmount();
  } finally {
    AppState.currentState = previous;
  }
});
