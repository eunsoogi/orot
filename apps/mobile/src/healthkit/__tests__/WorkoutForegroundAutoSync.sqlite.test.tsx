import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import { AppState, type AppStateStatus } from 'react-native';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import { OverviewWorkoutHeartRateCard } from '../../routes/overview/OverviewWorkoutHeartRateCard';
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

jest.mock('../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));

test.each(['Records', 'Overview'] as const)(
  '%s retains the workout value when foreground auto-sync commits only status/cursor metadata',
  async surface => {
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
    const value = () =>
      surface === 'Overview'
        ? screen.queryByText('120 BPM')
        : screen.queryByLabelText(/120 BPM/);
    try {
      const database = await openLocalAgentMemoryDatabase();
      const repository = bindProtectedLocalRepositories(
        lane.repository,
        database,
        () => true,
      );
      await lane.repository.putSyncCheckpoint({
        key: healthKitAutoSyncCheckpointKey('workouts'),
        value: 'requested',
        updatedAt: new Date(to).toISOString(),
      });
      await repository.putSyncCheckpoint({
        key: healthKitAutoSyncStatusCheckpointKey,
        value: 'complete',
        updatedAt: new Date(to).toISOString(),
      });
      const view = await render(
        surface === 'Overview' ? (
          <OverviewWorkoutHeartRateCard active width={302} />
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
      const proof = lane.holdFirstProtectionProbe();
      await act(async () => {
        phase('inactive');
        phase('background');
        phase('active');
        await proof.entered;
        expect(
          await runPreviouslyRequestedHealthKit(
            {
              repository,
              healthKit: healthKit([page({ cursor: 'new-anchor' })]),
              now: () => new Date(to + 1).toISOString(),
            },
            'automatic',
          ),
        ).toMatchObject({ status: 'complete' });
        proof.release(true);
      });
      expect(value()).toBeTruthy();
      expect(
        await repository.getSyncCheckpoint('healthkit:workouts:workouts'),
      ).toMatchObject({ value: 'new-anchor' });
      expect(
        await repository.getSyncCheckpoint(
          healthKitAutoSyncStatusCheckpointKey,
        ),
      ).toMatchObject({
        value: 'complete',
        updatedAt: new Date(to + 1).toISOString(),
      });
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
      expect(lane.requestReadAuthorizations).not.toHaveBeenCalled();
      await view.unmount();
    } finally {
      subscription.mockRestore();
      AppState.currentState = prior;
      lane.close();
    }
  },
);
