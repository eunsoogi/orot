import { waitFor } from '@testing-library/react-native';
import {
  AppState,
  DeviceEventEmitter,
  NativeModules,
  type AppStateStatus,
} from 'react-native';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { saveHealthKitAutoSyncSelection } from '../autoSyncCheckpoint';
import { observeForegroundWorkoutChanges } from '../foregroundWorkoutObservation';
import { page, observedAt } from '../commonObservations/testSupport/sync';
import { healthKitSample } from '../commonObservations/testSupport';
import { healthKitSampleChangesCheckpointKey } from '../sampleChangesCheckpoint';
import { subscribeWorkoutImportCommitted } from '../workoutImportEvents';
import {
  loadWorkoutObservationStorage,
  syncObservedWorkoutChanges,
} from '../workoutAnchoredObservation';
import { healthKit, workoutChangeBridge } from '../nativeBridge';

jest.mock('../nativeBridge', () => ({
  healthKit: { querySampleChanges: jest.fn() },
  workoutChangeBridge: jest.fn(),
}));
jest.mock('../workoutAnchoredObservation', () => {
  const actual = jest.requireActual('../workoutAnchoredObservation');
  return {
    ...actual,
    loadWorkoutObservationStorage: jest.fn(),
    syncObservedWorkoutChanges: jest.fn(actual.syncObservedWorkoutChanges),
  };
});

function latch() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => {
    resolve = done;
  });
  return { promise, resolve };
}

test.each(['ordinary background', 'native protected-data loss'] as const)(
  'a committed first page is notified only while the exact protection epoch remains current: %s',
  async mode => {
    const connection = openSqliteTestDatabase(':memory:');
    const repository = createRecordRepository(connection.database);
    await runMigrations(connection.database);
    await saveHealthKitAutoSyncSelection(
      repository,
      ['workouts'],
      () => observedAt,
    );
    const previousPhase = AppState.currentState;
    const previousNative = NativeModules.ConversationExecutionModule;
    const phases = new Set<(phase: AppStateStatus) => void>();
    const phaseObserver = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_event, receive) => {
        phases.add(receive);
        return { remove: () => phases.delete(receive) };
      });
    AppState.currentState = 'active';
    // Frame the real native event filter's race: UIKit emits will-unavailable
    // before the Boolean can change, and the canonical facade is still the same.
    NativeModules.ConversationExecutionModule = {
      addListener: jest.fn(),
      removeListeners: jest.fn(),
      protectedDataAvailable: async () => true,
    };
    const second = latch(),
      release = latch();
    const setEnabled = jest.fn();
    const wake = jest.fn();
    const stopEvents = subscribeWorkoutImportCommitted(wake);
    let notify = () => {};
    const query = jest.mocked(healthKit.querySampleChanges);
    query.mockImplementation(async ({ cursor }) => {
      if (!cursor)
        return page({
          cursor: 'page-1',
          addedSamples: [healthKitSample('workouts')],
          hasMore: true,
        });
      second.resolve();
      await release.promise;
      throw new Error('second native page failed');
    });
    jest.mocked(workoutChangeBridge).mockReturnValue({
      subscribe(listener) {
        notify = listener;
        return () => {};
      },
      setEnabled,
    });
    jest.mocked(loadWorkoutObservationStorage).mockResolvedValue({
      openLocalStorage: async () => repository,
      openLocalAgentMemoryDatabase: async () => connection.database,
      isCurrentLocalAgentMemoryDatabase: db => db === connection.database,
    });
    const stop = observeForegroundWorkoutChanges();
    try {
      await waitFor(() => expect(setEnabled).toHaveBeenCalledWith(true));
      notify();
      const operation = jest
        .mocked(syncObservedWorkoutChanges)
        .mock.results.at(-1)?.value;
      if (!operation)
        throw new Error('The enabled watcher did not dispatch the owned sync.');
      // A failure before the second page is a fixture/setup failure, not a race result.
      await Promise.race([
        second.promise,
        operation.then(() => {
          throw new Error(
            'The owned sync did not reach its second anchored page.',
          );
        }),
      ]);
      const key = healthKitSampleChangesCheckpointKey('workouts', 'workouts');
      expect(await repository.list('health_observation')).toHaveLength(1);
      expect(await repository.getSyncCheckpoint(key)).toMatchObject({
        value: 'page-1',
      });
      if (mode === 'native protected-data loss') {
        DeviceEventEmitter.emit('ConversationExecutionChanged', {
          kind: 'protectedData',
          available: false,
        });
      } else {
        AppState.currentState = 'background';
        for (const receive of phases) receive('background');
      }
      release.resolve();
      await expect(operation).rejects.toThrow('second native page failed');
      expect(query).toHaveBeenCalledTimes(2);
      expect(wake).toHaveBeenCalledTimes(
        mode === 'ordinary background' ? 1 : 0,
      );
      expect(await repository.getSyncCheckpoint(key)).toMatchObject({
        value: 'page-1',
      });
    } finally {
      release.resolve();
      stop();
      stopEvents();
      phaseObserver.mockRestore();
      AppState.currentState = previousPhase;
      NativeModules.ConversationExecutionModule = previousNative;
      jest.clearAllMocks();
      connection.close();
    }
  },
);
