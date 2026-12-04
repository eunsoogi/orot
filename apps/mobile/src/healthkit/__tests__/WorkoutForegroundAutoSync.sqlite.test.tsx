import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import { AppState, type AppStateStatus } from 'react-native';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import { OverviewMetrics } from '../../routes/overview/OverviewMetrics';
import { saveOverviewMetricSelection } from '../../routes/overview/metricSelection';
import { setup } from '../../routes/overview/testSupport/overviewWorkoutCardHarness';
import { HealthRecordsWorkoutMonthHeartRate } from '../HealthRecordsWorkoutMonthHeartRate';
import {
  healthKitAutoSyncCheckpointKey,
  healthKitAutoSyncStatusCheckpointKey,
} from '../autoSyncCheckpoint';
import { runPreviouslyRequestedHealthKit } from '../autoSync';
import { openLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import { bindProtectedLocalRepositories } from '../../storage/workoutStepAnchorContract';
import { healthKit, page } from '../commonObservations/testSyncSupport';
import { commonObservationFeatures } from '../commonObservations/types';
import { healthKitSampleChangesCheckpointKey } from '../sampleChangesCheckpoint';
const cases = (['Records', 'Overview'] as const).flatMap(surface =>
  commonObservationFeatures.map(feature => [surface, feature] as const),
);

jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: () => true,
}));

jest.mock('../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));

test.each(cases)(
  '%s retains the workout value during an explicit empty anchored sync after return for %s',
  async (surface, feature) => {
    const prior = AppState.currentState;
    AppState.currentState = 'active';
    const lane = await setup(openOpSqliteFileQueue());
    const listeners = new Set<(phase: AppStateStatus) => void>();
    const subscription = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_kind, callback) => {
        listeners.add(callback);
        return {
          remove: () => {
            listeners.delete(callback);
          },
        };
      });
    const phase = (state: 'active' | 'inactive' | 'background') => {
      AppState.currentState = state;
      lane.transition(state);
      for (const callback of [...listeners]) callback(state);
    };
    const to = Date.now() + 100;
    const value = () => screen.queryByLabelText(/120 BPM/);
    try {
      const database = await openLocalAgentMemoryDatabase();
      const repository = bindProtectedLocalRepositories(
        lane.repository,
        database,
        () => true,
      );
      await lane.repository.putSyncCheckpoint({
        key: healthKitAutoSyncCheckpointKey(feature),
        value: 'requested',
        updatedAt: new Date(to).toISOString(),
      });
      await repository.putSyncCheckpoint({
        key: healthKitAutoSyncStatusCheckpointKey,
        value: 'complete',
        updatedAt: new Date(to).toISOString(),
      });
      await saveOverviewMetricSelection(lane.repository, ['heartRate']);
      const view = await render(
        surface === 'Overview' ? (
          <OverviewMetrics />
        ) : (
          <HealthRecordsWorkoutMonthHeartRate
            window={{
              fromInclusive: new Date(to - 30 * 86400_000).toISOString(),
              toInclusive: new Date(to).toISOString(),
            }}
          />
        ),
      );
      await waitFor(() => expect(value()).toBeTruthy());
      await act(async () => {
        phase('inactive');
        phase('background');
        phase('active');
        expect(
          await runPreviouslyRequestedHealthKit(
            {
              repository,
              healthKit: healthKit([page({ cursor: 'new-anchor' })]),
              now: () => new Date(to + 1).toISOString(),
            },
            'manual',
          ),
        ).toMatchObject({ status: 'complete' });
      });
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
      expect(value()).toBeTruthy();
      expect(
        await repository.getSyncCheckpoint(
          healthKitSampleChangesCheckpointKey(feature, feature),
        ),
      ).toMatchObject({ value: 'new-anchor' });
      expect(
        await repository.getSyncCheckpoint(
          healthKitAutoSyncStatusCheckpointKey,
        ),
      ).toMatchObject({
        value: 'complete',
        updatedAt: new Date(to + 1).toISOString(),
      });
      expect(lane.requestReadAuthorizations).not.toHaveBeenCalled();
      await view.unmount();
    } finally {
      subscription.mockRestore();
      AppState.currentState = prior;
      lane.close();
    }
  },
);
