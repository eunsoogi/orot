import { act, render, screen, waitFor } from '@testing-library/react-native';
import { AppState, NativeModules } from 'react-native';
import { NavigationRouteScrollView } from '../../navigation/NavigationRouteScrollView';
import {
  openLocalAgentMemoryDatabase,
  readIsolatedOverview,
  isCurrentLocalAgentMemoryDatabase,
} from '../../storage/secureDatabase';
import { overviewReadContinuity } from '../../storage/overviewReadContinuity';
import OverviewRoute from '../OverviewRoute';
import {
  createStartupOverviewHandoff,
  StartupOverviewContext,
} from './startupOverviewHandoff';
import { saveOverviewMetricSelection } from './metricSelection';
import type { OverviewMetricProjection } from './metricProjection';
import { captureOverviewAppState } from './testSupport/overviewHeartForegroundFixture';
import { resultFor, setup } from './testSupport/overviewWorkoutCardHarness';
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: jest.fn(() => true),
}));
jest.mock('../../storage/secureDatabase', () => ({
  readIsolatedOverview: jest.fn(),
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));
function metric(
  name: 'heartRate' | 'sleep',
  latest: number,
): OverviewMetricProjection {
  return {
    metric: name,
    unit: name === 'sleep' ? 'min' : 'count/min',
    timeZone: 'UTC',
    source: 'Synthetic',
    measuredAt: null,
    days: [],
    latest: { date: '2035-01-14', value: latest },
    comparison: {
      previous: latest - 3,
      recent: latest,
      previousCoverage: 1,
      recentCoverage: 1,
      previousDates: ['2035-01-07'],
      recentDates: ['2035-01-14'],
    },
  };
}

test.each([
  'unchanged',
  'adopted-unchanged',
  'native-lock-aba',
  'protected-lock',
  'different-zone',
  'zone-changes-during-final-proof',
  'writer-change',
  'selection-change',
  'writer-replaced',
  'missing-native-proof',
] as const)(
  'independently restarts interrupted workout only with exact ordinary chart continuity: %s',
  async outcome => {
    const lane = await setup();
    if (outcome === 'zone-changes-during-final-proof')
      lane.queryWorkoutPeriodHeartRate
        .mockImplementationOnce(async request => resultFor(request))
        .mockImplementation(async request => ({
          ...resultFor(request),
          mean: 132,
        }));
    const originalPhase = AppState.currentState;
    AppState.currentState = 'active';
    const app = captureOverviewAppState();
    const confirm = jest.mocked(readIsolatedOverview);
    const workoutAdmission = lane.holdSecondProbe();
    const resolved = new Intl.DateTimeFormat().resolvedOptions();
    let timeZone = resolved.timeZone;
    const timezone = jest
      .spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
      .mockImplementation(() => ({ ...resolved, timeZone }));
    const originalBridge = NativeModules.ConversationExecutionModule;
    let generation = '01010101-0101-0101-0101-010101010101';
    let reads = 0;
    let enterFinal!: () => void;
    let releaseFinal!: () => void;
    const finalStarted = new Promise<void>(resolve => {
      enterFinal = resolve;
    });
    const finalHeld = new Promise<void>(resolve => {
      releaseFinal = resolve;
    });
    let releaseReplacement!: () => void;
    const replacementHeld = new Promise<void>(resolve => {
      releaseReplacement = resolve;
    });
    NativeModules.ConversationExecutionModule =
      outcome === 'missing-native-proof'
        ? {}
        : {
            async encounterProtectedDataGeneration() {
              if (
                ++reads === 3 &&
                outcome === 'zone-changes-during-final-proof'
              ) {
                enterFinal();
                await finalHeld;
              }
              return generation;
            },
          };
    const owner = await openLocalAgentMemoryDatabase();
    const acquire = overviewReadContinuity(owner, () =>
      isCurrentLocalAgentMemoryDatabase(owner),
    );
    confirm.mockImplementation(async (_when, _signal, publish) => {
      const first = confirm.mock.calls.length === 1;
      if (!first && outcome === 'zone-changes-during-final-proof')
        await replacementHeld;
      const proof = await acquire?.();
      publish(
        {
          selection:
            !first && outcome === 'selection-change'
              ? ['sleep', 'steps']
              : ['sleep', 'heartRate'],
          chart: {
            metrics: {
              heartRate: metric('heartRate', first ? 74 : 78),
              sleep: metric('sleep', 410),
            },
            quantityTruncated: false,
          },
        },
        proof,
      );
      return 'published';
    });
    const startup =
      outcome === 'adopted-unchanged'
        ? createStartupOverviewHandoff()
        : undefined;
    startup?.prepare(async (now, controller) => {
      let loan:
        | import('../../storage/startupOverviewProjection').StartupOverviewLoan
        | undefined;
      await confirm(now, controller.signal, (snapshot, continuity) => {
        loan = {
          snapshot,
          ...(continuity ? { continuity } : {}),
          confirm: async () => true,
          current: () => true,
        };
      });
      return loan;
    });
    const view = await render(
      <StartupOverviewContext.Provider value={startup}>
        <NavigationRouteScrollView>
          <OverviewRoute
            appointment={null}
            appointmentState="ready"
            onPrepareVisit={jest.fn()}
            onOpenSchedule={jest.fn()}
            onEditMetricSelection={jest.fn()}
          />
        </NavigationRouteScrollView>
      </StartupOverviewContext.Provider>,
    );
    try {
      await workoutAdmission.entered;
      expect(await screen.findByText('74 BPM')).toBeVisible();
      expect(screen.getByTestId('overview-recent-change-sleep')).toBeVisible();
      expect(confirm).toHaveBeenCalledTimes(1);
      await act(async () => {
        app.move('background');
        lane.transition('background');
      });
      if (outcome === 'native-lock-aba')
        generation = '02020202-0202-0202-0202-020202020202';
      if (outcome === 'different-zone') timeZone = 'Antarctica/Troll';
      if (outcome === 'protected-lock') {
        await act(() => lane.revoke());
        expect(screen.queryByText('74 BPM')).toBeNull();
      }
      if (outcome === 'writer-replaced') lane.replaceOwner();
      if (outcome === 'selection-change')
        await saveOverviewMetricSelection(lane.repository, ['sleep', 'steps']);
      if (outcome === 'writer-change')
        await owner.execute(
          'UPDATE health_observations SET ingested_at = ingested_at',
        );
      await act(async () => {
        app.move('active');
        lane.transition('active');
      });
      await act(async () => workoutAdmission.release(true));
      if (outcome === 'protected-lock') {
        expect(confirm).toHaveBeenCalledTimes(1);
        expect(screen.queryByText('74 BPM')).toBeNull();
        expect(lane.queryWorkoutPeriodHeartRate).not.toHaveBeenCalled();
        return;
      }
      const retained =
        outcome === 'unchanged' || outcome === 'adopted-unchanged';
      if (retained) {
        await waitFor(() => expect(screen.getByText('120 BPM')).toBeVisible());
        expect(screen.getByText('74 BPM')).toBeVisible();
      } else if (outcome === 'zone-changes-during-final-proof') {
        await finalStarted;
        expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
        timeZone = 'Antarctica/Troll';
        await act(async () => releaseFinal());
        expect(screen.queryByText('120 BPM')).toBeNull();
        await waitFor(() => expect(confirm).toHaveBeenCalledTimes(2));
        expect(screen.queryByText('74 BPM')).toBeNull();
        await act(async () => releaseReplacement());
        expect(await screen.findByText('78 BPM')).toBeVisible();
      } else if (outcome === 'selection-change') {
        await waitFor(() => expect(screen.queryByText('74 BPM')).toBeNull());
        expect(lane.queryWorkoutPeriodHeartRate).not.toHaveBeenCalled();
      } else {
        expect(await screen.findByText('78 BPM')).toBeVisible();
        expect(screen.queryByText('74 BPM')).toBeNull();
      }
      expect(screen.getByTestId('overview-recent-change-sleep')).toBeVisible();
      expect(confirm).toHaveBeenCalledTimes(retained ? 1 : 2);
    } finally {
      releaseFinal();
      releaseReplacement();
      await view.unmount();
      timezone.mockRestore();
      NativeModules.ConversationExecutionModule = originalBridge;
      app.restore();
      AppState.currentState = originalPhase;
      await lane.close();
    }
  },
);
