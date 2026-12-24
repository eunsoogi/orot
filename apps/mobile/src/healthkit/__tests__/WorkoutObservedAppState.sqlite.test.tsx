import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/focusedNavigator';
import '../../../test-support/mocks/ownedMemoryDatabase';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import {
  AppState,
  DeviceEventEmitter,
  NativeModules,
  type AppStateStatus,
} from 'react-native';
import type { HealthObservationPageLoader } from '@orot/storage';
import { renderWithRootSafeArea } from '../../../test-support/safeAreaTestProviders';
import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import { NavigationContentTransition } from '../../navigation/NavigationContentTransition';
import {
  resultFor,
  setup,
} from '../../routes/overview/testSupport/overviewWorkoutCardHarness';
import { OverviewMetrics } from '../../routes/overview/OverviewMetrics';
import { saveOverviewMetricSelection } from '../../routes/overview/metricSelection';
import { notifyWorkoutImportCommitted } from '../workoutImportEvents';
import { commitFixtureRecordsWorkoutWake } from '../testSupport/recordsObservedCommitFixture';
import { workoutReadDiagnostics } from '../workoutReadDiagnostics';
import { HealthRecordsLibraryScreen } from '../HealthRecordsLibraryScreen';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';

const actual = jest.requireActual<
  typeof import('../../ragConversation/conversationExecutionNative')
>('../../ragConversation/conversationExecutionNative');

test.each(['Overview', 'Records'] as const)(
  '%s keeps mounted workout output on ordinary AppState cycles and retains output through the lock event',
  async surface => {
    const prior = AppState.currentState;
    const native = NativeModules.ConversationExecutionModule;
    const diagnostics = NativeModules.OrotProviderDiagnostics;
    AppState.currentState = 'active';
    const queue = openOpSqliteFileQueue();
    const lane = await setup(queue);
    const statements: string[] = [];
    queue.observeControl(sql => statements.push(sql));
    queue.observeSubmit(sql => statements.push(sql));
    const report = jest.fn();
    const protectedNow = jest.fn(async () => true);
    NativeModules.OrotProviderDiagnostics = { enabled: true, report };
    NativeModules.ConversationExecutionModule = {
      addListener: jest.fn(),
      removeListeners: jest.fn(),
      protectedDataAvailable: protectedNow,
    };
    jest
      .mocked(conversationExecutionNative)
      .mockImplementation(actual.conversationExecutionNative);
    const callbacks = new Set<(phase: AppStateStatus) => void>();
    const subscribe = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_type, event) => {
        callbacks.add(event);
        return { remove: () => callbacks.delete(event) };
      });
    const phase = (state: AppStateStatus) =>
      act(() => {
        AppState.currentState = state;
        for (const callback of [...callbacks]) callback(state);
      });
    try {
      // With one card, the row remounts when the heart rate chart settles.
      await saveOverviewMetricSelection(lane.repository, [
        'heartRate',
        'sleep',
      ]);
      lane.queryWorkoutPeriodHeartRate.mockImplementation(async request => ({
        ...resultFor(request),
        workoutCohortPolicy: 'exact-visible-native-cohort',
      }));
      const loader: HealthObservationPageLoader = Object.assign(
        jest.fn(async () => ({ records: [], nextCursor: null })),
        { readMonthChart: jest.fn(async () => new Promise<never>(() => {})) },
      );
      const view = await renderWithRootSafeArea(
        <NavigationContentTransition transitionKey={surface}>
          {surface === 'Overview' ? (
            <OverviewMetrics />
          ) : (
            <HealthRecordsLibraryScreen
              loadObservations={loader}
              onBack={jest.fn()}
              onOpenHealthImport={jest.fn()}
              onOpenDetail={jest.fn()}
            />
          )}
        </NavigationContentTransition>,
      );
      if (surface === 'Records')
        await fireEvent.press(
          screen.getByTestId('health-record-filter-workouts'),
        );
      const value = await screen.findByLabelText(/120 BPM/);
      const calls = () => lane.queryWorkoutPeriodHeartRate.mock.calls.length;
      const cause = () =>
        report.mock.calls
          .filter(call => call[1] === surface.toLowerCase() + '_cause')
          .map(call => call[2]);
      expect(calls()).toBe(1);
      if (surface === 'Records') expect(cause()).toEqual(['initial']);
      const beforeReturn = statements.length;
      for (let i = 0; i < 2; i++) {
        await phase('inactive');
        await phase('background');
        await phase('active');
        expect(screen.queryByLabelText(/120 BPM/)).toBe(value);
        expect(calls()).toBe(1);
      }
      expect(
        report.mock.calls.filter(
          call =>
            call[0] === 'workout_period' &&
            call[1] === 'shared_bridge' &&
            call[2] === 'started',
        ),
      ).toHaveLength(1);
      if (surface === 'Records') {
        expect(cause()).toEqual(['initial']);
        expect(statements.slice(beforeReturn)).toEqual([]);
      }
      lane.queryWorkoutPeriodHeartRate.mockImplementationOnce(
        async request => ({
          ...resultFor(request),
          mean: 121,
          workoutCohortPolicy: 'exact-visible-native-cohort',
        }),
      );
      await act(async () => {
        if (surface === 'Records')
          await commitFixtureRecordsWorkoutWake(lane.repository, 'workouts');
        else notifyWorkoutImportCommitted();
      });
      // A bridge call count only proves dispatch, not that the new snapshot settled.
      const refreshed = await screen.findByLabelText(/121 BPM/);
      expect(refreshed).toBeVisible();
      expect(calls()).toBe(2);
      if (surface === 'Records')
        expect(cause()).toEqual(['initial', 'sourceCommit']);
      const beforeLock = statements.length;
      await phase('inactive');
      await phase('background');
      protectedNow.mockResolvedValue(false);
      await act(() =>
        DeviceEventEmitter.emit('ConversationExecutionChanged', {
          kind: 'protectedData',
          available: false,
        }),
      );
      expect(screen.getByLabelText(/121 BPM/)).toBeVisible();
      protectedNow.mockResolvedValue(true);
      await phase('active');
      await act(() =>
        DeviceEventEmitter.emit('ConversationExecutionChanged', {
          kind: 'protectedData',
          available: true,
        }),
      );
      await waitFor(() =>
        expect(screen.queryByLabelText(/121 BPM/)).toBe(refreshed),
      );
      expect(calls()).toBe(2);
      if (surface === 'Records')
        expect(statements.slice(beforeLock)).toEqual([]);
      if (surface === 'Records')
        expect(cause()).toEqual(['initial', 'sourceCommit']);
      expect(lane.requestReadAuthorizations).not.toHaveBeenCalled();
      await view.unmount();
    } finally {
      subscribe.mockRestore();
      AppState.currentState = prior;
      NativeModules.ConversationExecutionModule = native;
      NativeModules.OrotProviderDiagnostics = diagnostics;
      await lane.close();
    }
  },
);

test('workout causes are opt-in and reject shared scope', () => {
  const original = NativeModules.OrotProviderDiagnostics;
  const report = jest.fn();
  try {
    NativeModules.OrotProviderDiagnostics = { enabled: false, report };
    workoutReadDiagnostics('records').started('initial');
    NativeModules.OrotProviderDiagnostics.enabled = true;
    workoutReadDiagnostics('shared').started('initial');
    expect(report).not.toHaveBeenCalled();
    workoutReadDiagnostics('records').started('sourceOwnerInvalid');
    expect(report.mock.calls).toEqual([
      ['workout_period', 'records_cause', 'sourceOwnerInvalid'],
    ]);
  } finally {
    NativeModules.OrotProviderDiagnostics = original;
  }
});
