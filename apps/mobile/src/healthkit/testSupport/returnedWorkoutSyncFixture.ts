import { AppState, type AppStateStatus } from 'react-native';
import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import { setup } from '../../routes/overview/testSupport/overviewWorkoutCardHarness';
import { openLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import { bindProtectedLocalRepositories } from '../../storage/workoutStepAnchorContract';
import {
  healthKitAutoSyncCheckpointKey,
  healthKitAutoSyncStatusCheckpointKey,
} from '../autoSyncCheckpoint';

/** A stored workout and an earlier completed sync of `feature`, with the app
 * phase events that every mounted view receives when the person returns. */
export async function openReturnedWorkoutSync(
  feature: Parameters<typeof healthKitAutoSyncCheckpointKey>[0],
) {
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
  const close = () => {
    subscription.mockRestore();
    AppState.currentState = prior;
    lane.close();
  };
  const to = Date.now() + 100;
  const updatedAt = new Date(to).toISOString();
  try {
    const repository = bindProtectedLocalRepositories(
      lane.repository,
      await openLocalAgentMemoryDatabase(),
      () => true,
    );
    await lane.repository.putSyncCheckpoint({
      key: healthKitAutoSyncCheckpointKey(feature),
      value: 'requested',
      updatedAt,
    });
    await repository.putSyncCheckpoint({
      key: healthKitAutoSyncStatusCheckpointKey,
      value: 'complete',
      updatedAt,
    });
    return {
      lane,
      repository,
      to,
      close,
      leaveAndReturn() {
        for (const state of ['inactive', 'background', 'active'] as const) {
          AppState.currentState = state;
          lane.transition(state);
          for (const callback of [...listeners]) callback(state);
        }
      },
    };
  } catch (error) {
    close();
    throw error;
  }
}
