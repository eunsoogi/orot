import { captureColdOverviewHostTrace } from '../test-support/coldOverviewHostTrace';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import type { ConversationSessions } from '../src/ragConversation/conversationSessions';
import {
  createRecordRepository,
  runMigrations,
  type SqlDatabase,
} from '@orot/storage';
import App from '../App';
import { appearanceStore } from '../src/assistantAppearance/appearanceStore';
import { rootURLBridge } from '../src/appEntry/rootURLBridge';
import { syncLocalPreviouslyRequestedHealthKit } from '../src/healthkit/autoSyncLocal';
import { createAppointmentStore } from '../test-helpers/appointmentStore';
import { openSqliteTestDatabase } from '../../../packages/storage/__tests__/sqliteTestDatabase';
import { ensureHealthContextGeneration } from '../src/healthEvidence/healthContext/generation';
import { readSelectedOverviewProjection } from '../src/routes/overview/selectedOverviewSnapshot';
import { saveOverviewWidgetSelection } from '../src/routes/overview/metricSelection';
import { useOverviewMetrics } from '../src/routes/overview/useOverviewMetrics';

jest.mock('../src/routes/overview/useOverviewMetrics');
const mockConversationOwners: ConversationSessions[] = [];
jest.mock('../src/routes/overview/useOverviewDailyReportArtifact', () => ({
  useOverviewDailyReportArtifact: () => {
    const { useConversationSessions } = jest.requireActual<
      typeof import('../src/ragConversation/ConversationSessionsContext')
    >('../src/ragConversation/ConversationSessionsContext');
    function OwnerProbe() {
      mockConversationOwners.push(useConversationSessions());
      return null;
    }
    const {
      OverviewArtifactWidget,
    } = require('../src/routes/overview/OverviewArtifactWidget');
    return (
      <>
        <OwnerProbe />
        <OwnerProbe />
        <OverviewArtifactWidget
          intent="daily-report"
          state={{ status: 'empty' }}
          onCreate={jest.fn()}
        />
      </>
    );
  },
}));
jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);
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
jest.mock('../src/appEntry/rootURLBridge', () => ({
  rootURLBridge: {
    peek: jest.fn(),
    acknowledge: jest.fn(),
    subscribe: jest.fn(() => () => {}),
  },
}));
jest.mock('../src/appointmentReminders/nativeReminderBridge', () => ({
  appointmentReminderPort: {
    readSelection: jest.fn(async () => null),
    authorizationStatus: jest.fn(async () => 'authorized'),
    replace: jest.fn(async () => {}),
  },
  consumeAppointmentReminderTarget: jest.fn(async () => null),
  consumeDailyReminderTarget: jest.fn(async () => null),
  acknowledgeDailyReminderTarget: jest.fn(),
  subscribeAppointmentReminderOpened: jest.fn(() => () => {}),
}));
jest.mock('../src/replyNotifications/nativeReplyNotifications', () => ({
  nativeReplyNotifications: () => ({
    consumeTarget: async () => null,
    clear: async () => {},
  }),
}));
jest.mock('../src/appointmentReminders/dailyReminderIntentStore', () => ({
  dailyReminderIntentStore: {
    read: jest.fn(async () => null),
    write: jest.fn(),
  },
}));
jest.mock(
  '../src/aiFeatures/integration/dailyReportConversationIntentStore',
  () => ({
    dailyReportConversationIntentStore: {
      read: async () => null,
      version: () => 0,
      retryDismissals: async () => {},
    },
  }),
);

test.each(['settled', 'recovered', 'appearance-retry'] as const)(
  'configured App keeps the startup splash over the stock scene until its first display through initial inbox %s',
  async mode => {
    const finishTrace = captureColdOverviewHostTrace('app-' + mode);
    jest.clearAllMocks();
    mockConversationOwners.length = 0;
    const before = AppState.currentState;
    AppState.currentState = 'active';
    const { database, close } = openSqliteTestDatabase(':memory:');
    const appointments = createAppointmentStore([]);
    const providerRead = jest.fn(async () => null);
    let release!: () => void;
    const blocked = new Promise<void>(done => {
      release = done;
    });
    let unavailable = mode === 'recovered';
    jest.mocked(rootURLBridge.peek).mockImplementation(async () => {
      await blocked;
      if (unavailable) throw new Error('Synthetic native inbox unavailable');
      return null;
    });
    let appearanceUnavailable = mode === 'appearance-retry';
    jest.mocked(appearanceStore.load).mockImplementation(async configured => {
      if (appearanceUnavailable)
        throw new Error('Synthetic appearance read failure');
      configured?.(database as SqlDatabase);
      return { avatar: 'neutral', name: null };
    });
    try {
      await runMigrations(database);
      await ensureHealthContextGeneration(database);
      await saveOverviewWidgetSelection(createRecordRepository(database), [
        'sleep',
        'steps',
      ]);
      const snapshot = await readSelectedOverviewProjection(
        database,
        new Date(),
      );
      jest.mocked(useOverviewMetrics).mockReturnValue({
        selection: snapshot.selection,
        ...(snapshot.widgets ? { widgets: snapshot.widgets } : {}),
        metrics: snapshot.chart.metrics,
        quantityTruncated: snapshot.chart.quantityTruncated,
        state: 'ready',
        retry: jest.fn(),
        save: jest.fn(),
      });
      const app = await render(
        <App
          loadAppointments={async () => appointments.repository}
          loadRecordings={async () => []}
          aiFeatureServiceDependencies={{
            selectedAi: {
              selectionStore: {
                load: providerRead,
                save: jest.fn(),
                clear: jest.fn(),
              },
            },
          }}
        />,
      );
      try {
        if (mode === 'appearance-retry') {
          const recovery = await screen.findByTestId(
            'startup-recovery-surface',
          );
          expect(appointments.list).not.toHaveBeenCalled();
          appearanceUnavailable = false;
          await fireEvent.press(within(recovery).getByRole('button'));
        }
        // The splash stays over the mounted route while the inbox settles.
        expect(screen.getByTestId('startup-surface')).toBeVisible();
        await waitFor(() => expect(appointments.list).toHaveBeenCalled());
        expect(screen.queryByTestId('overview-screen')).toBeNull();
        expect(
          screen.getByTestId('overview-screen', {
            includeHiddenElements: true,
          }),
        ).toBeTruthy();
        expect(providerRead).not.toHaveBeenCalled();
        expect(syncLocalPreviouslyRequestedHealthKit).not.toHaveBeenCalled();
        await act(async () => release());
        if (mode === 'recovered') {
          const recovery = await screen.findByTestId(
            'startup-recovery-surface',
          );
          // A genuine inbox failure offers Retry over the mounted scene.
          expect(
            screen.getByTestId('overview-screen', {
              includeHiddenElements: true,
            }),
          ).toBeTruthy();
          expect(providerRead).not.toHaveBeenCalled();
          expect(syncLocalPreviouslyRequestedHealthKit).not.toHaveBeenCalled();
          unavailable = false;
          await fireEvent.press(within(recovery).getByRole('button'));
        }
        expect(await screen.findByTestId('overview-screen')).toBeVisible();
        expect(screen.queryByTestId('startup-surface')).toBeNull();
        expect(screen.getByTestId('startup-retained-scene')).not.toHaveProp(
          'pointerEvents',
          'none',
        );
        expect(syncLocalPreviouslyRequestedHealthKit).toHaveBeenCalledTimes(1);
        expect(rootURLBridge.acknowledge).not.toHaveBeenCalled();
        const startupOwner = mockConversationOwners[0];
        expect(mockConversationOwners.length).toBeGreaterThanOrEqual(2);
        const initialOwnerReads = jest.mocked(appearanceStore.load).mock.calls
          .length;
        await fireEvent.press(
          screen.getByTestId('assistant-floating-identity'),
        );
        await fireEvent.changeText(
          screen.getByPlaceholderText('어떤 이름으로 부를까요?'),
          'Synthetic assistant',
        );
        await fireEvent.press(screen.getByTestId('assistant-appearance-save'));
        expect(await screen.findByText('Synthetic assistant')).toBeVisible();
        expect(screen.getByTestId('startup-retained-scene')).not.toHaveProp(
          'pointerEvents',
          'none',
        );
        expect(appearanceStore.load).toHaveBeenCalledTimes(initialOwnerReads);
        expect([...new Set(mockConversationOwners)]).toEqual([startupOwner]);
        expect(syncLocalPreviouslyRequestedHealthKit).toHaveBeenCalledTimes(1);
      } finally {
        await app.unmount();
      }
    } finally {
      finishTrace();
      release();
      close();
      AppState.currentState = before;
    }
  },
);
