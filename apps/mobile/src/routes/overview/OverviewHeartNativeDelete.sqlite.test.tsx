import { act, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import { syncCommonObservationChanges } from '../../healthkit/commonObservations/sync';
import { healthKitSample } from '../../healthkit/commonObservations/testSupport';
import {
  healthKit,
  page,
} from '../../healthkit/commonObservations/testSyncSupport';
import { healthKitSampleChangesCheckpointKey } from '../../healthkit/sampleChangesCheckpoint';
import { openLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import { bindProtectedLocalRepositories } from '../../storage/workoutStepAnchorContract';
import { OverviewMetrics } from './OverviewMetrics';
import { saveOverviewMetricSelection } from './metricSelection';
import { resultFor, setup } from './testSupport/overviewWorkoutCardHarness';

jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: () => true,
}));
jest.mock('../../storage/secureDatabase', () => ({
  openLocalStorage: jest.fn(),
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));

test.each(['unmirrored', 'mirrored', 'aborted', 'rolled-back'] as const)(
  'reconciles native Heart Rate deletion once on the same workout cohort (%s)',
  async mode => {
    const lane = await setup(openOpSqliteFileQueue());
    const db = await openLocalAgentMemoryDatabase();
    const repository = bindProtectedLocalRepositories(
      lane.repository,
      db,
      () => true,
    );
    const previous = AppState.currentState;
    AppState.currentState = 'active';
    const now = new Date().toISOString();
    const sample = healthKitSample('heartRate', {
      id: 'synthetic-HR',
      startDate: now,
      endDate: now,
    });
    const anchorKey = healthKitSampleChangesCheckpointKey(
      'heartRate',
      'heartRate',
    );
    const sync = (
      snapshot: ReturnType<typeof page>,
      current = () => true,
      read = healthKit([snapshot]).querySampleChanges,
    ) =>
      syncCommonObservationChanges({
        feature: 'heartRate',
        repository,
        healthKit: { querySampleChanges: read },
        permissionPreviouslyRequested: true,
        now: () => now,
        operationCurrent: current,
      });
    await saveOverviewMetricSelection(repository, ['heartRate']);
    await db.execute('PRAGMA temp_store = MEMORY');
    if (mode === 'mirrored')
      await sync(page({ addedSamples: [sample], cursor: 'previous-anchor' }));
    else
      await repository.putSyncCheckpoint({
        key: anchorKey,
        value: 'previous-anchor',
        updatedAt: now,
      });
    const view = await render(<OverviewMetrics />);
    try {
      expect(await screen.findByText('120 BPM')).toBeVisible();
      const native = lane.queryWorkoutPeriodHeartRate;
      expect(native).toHaveBeenCalledTimes(1);
      native.mockImplementationOnce(async request => ({
        ...resultFor(request),
        mean: 145,
      }));
      const change = page({
        deletedSampleIds: [sample.id],
        cursor: 'delete-anchor',
      });
      if (mode === 'aborted') {
        let current = true;
        const simulated = jest.fn(async () => {
          current = false;
          return change;
        });
        await act(async () => {
          await expect(sync(change, () => current, simulated)).rejects.toThrow(
            'observation retired',
          );
        });
      } else if (mode === 'rolled-back') {
        await db.execute(`CREATE TEMP TRIGGER synthetic_block_raw_hr_cursor BEFORE UPDATE ON main.healthkit_sync_checkpoints
          WHEN NEW.value='delete-anchor' BEGIN SELECT RAISE(ABORT, 'synthetic rollback'); END`);
        await act(async () => {
          await expect(sync(change)).rejects.toThrow('synthetic rollback');
        });
      } else {
        await act(async () => {
          const committed = await sync(change);
          expect(committed).toMatchObject({
            upserted: 0,
            deleted: mode === 'mirrored' ? 1 : 0,
            cursorAdvanced: true,
          });
        });
        expect(await screen.findByText('145 BPM')).toBeVisible();
        expect(native).toHaveBeenCalledTimes(2);
        expect(native.mock.calls[1]?.[0].workouts).toEqual(
          native.mock.calls[0]?.[0].workouts,
        );
        await act(async () => {
          await expect(sync(change)).rejects.toThrow(
            'without advancing its cursor',
          );
          await sync(page({ cursor: 'empty-anchor' }));
        });
        expect(native).toHaveBeenCalledTimes(2);
        expect(screen.getByText('145 BPM')).toBeVisible();
        return;
      }
      expect((await repository.getSyncCheckpoint(anchorKey))?.value).toBe(
        'previous-anchor',
      );
      expect(native).toHaveBeenCalledTimes(1);
      expect(screen.getByText('120 BPM')).toBeVisible();
    } finally {
      await view.unmount();
      AppState.currentState = previous;
      await lane.close();
    }
  },
);
