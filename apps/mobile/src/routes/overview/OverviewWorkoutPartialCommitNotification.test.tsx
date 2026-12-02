import { act, render, screen } from '@testing-library/react-native';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { healthKitSample } from '../../healthkit/commonObservations/testSupport';
import {
  healthKit,
  page,
} from '../../healthkit/commonObservations/testSyncSupport';
import { syncCommonObservationChanges } from '../../healthkit/commonObservations/sync';
import { createWorkoutCommitAuthority } from '../../healthkit/workoutAnchoredObservation';
import { healthKitSampleChangesCheckpointKey } from '../../healthkit/sampleChangesCheckpoint';
import { subscribeWorkoutImportCommitted } from '../../healthkit/workoutImportEvents';
import {
  notifyLocalDataCleared,
  subscribeLocalSourceDeletion,
} from '../../storage/localDataClearEvents';
import { OverviewWorkoutHeartRateCard } from './OverviewWorkoutHeartRateCard';
import {
  one,
  resultFor,
  setup,
} from './testSupport/overviewWorkoutCardHarness';

jest.mock('../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));

const another = '33445566-7788-4333-8333-333333333333';
const uid = '22334455-6677-4222-8222-222222222222';
const key = healthKitSampleChangesCheckpointKey('workouts', 'workouts');

test.each([
  'failure',
  'cancel',
  'replay',
  'two distinct commits',
  'no authority',
  'owner replaced',
  'store cleared',
  'common caller clear',
  'unreadable authority',
  'unknown authority null',
  'unknown authority undefined',
] as const)(
  'wakes the mounted workout only for a real commit with current authority (%s)',
  async mode => {
    const original = openSqliteTestDatabase(':memory:');
    const replacement =
      mode === 'owner replaced'
        ? openSqliteTestDatabase(':memory:')
        : undefined;
    const lane = await setup(original);
    const authority = createWorkoutCommitAuthority();
    let owner = original.database;
    const receipt = authority.capture(() => {
      if (mode === 'unreadable authority') throw new Error('authority failed');
      if (mode === 'unknown authority null') return null as unknown as boolean;
      if (mode === 'unknown authority undefined')
        return undefined as unknown as boolean;
      return original.database === owner;
    });
    const wakes = [
      'failure',
      'cancel',
      'replay',
      'two distinct commits',
    ].includes(mode);
    const notify = jest.fn();
    const unsubscribe = subscribeWorkoutImportCommitted(notify);
    const now = new Date();
    const sample = healthKitSample('workouts', {
      id: uid,
      startDate: new Date(+now - 120000).toISOString(),
      endDate: new Date(+now - 60000).toISOString(),
    });
    const two = mode === 'two distinct commits';
    const fixture = healthKit([]);
    let current = true;
    jest
      .mocked(fixture.querySampleChanges)
      .mockImplementation(async ({ cursor }) => {
        if (!cursor)
          return page({
            cursor: 'page-1',
            addedSamples: [sample],
            hasMore: true,
          });
        if (mode === 'common caller clear') notifyLocalDataCleared();
        if (mode === 'failure' || mode === 'common caller clear')
          throw new Error('second native page failed');
        if (mode !== 'replay' && !two) current = false;
        if (replacement) owner = replacement.database;
        if (mode === 'store cleared') authority.retire();
        return page({
          cursor: 'page-2',
          addedSamples: [two ? { ...sample, id: another } : sample],
        });
      });
    const view = await render(
      <OverviewWorkoutHeartRateCard active width={300} />,
    );
    try {
      expect(await screen.findByText('120 BPM')).toBeVisible();
      lane.queryWorkoutPeriodHeartRate.mockImplementationOnce(async q => ({
        ...resultFor(q),
        mean: 125,
      }));
      await act(async () => {
        // Attach the rejection handler immediately: expected failure is still delivered to caller.
        const pending = syncCommonObservationChanges({
          feature: 'workouts',
          healthKit: fixture,
          repository: lane.repository,
          now: () => now.toISOString(),
          ...(mode === 'common caller clear'
            ? {}
            : { operationCurrent: () => current }),
          ...(mode === 'no authority' ||
          mode === 'failure' ||
          mode === 'common caller clear' ||
          mode === 'replay' ||
          two
            ? {}
            : { committedWorkoutOwnerCurrent: receipt }),
        });
        if (mode === 'replay' || two)
          await expect(pending).resolves.toMatchObject({
            upserted: two ? 2 : 1,
          });
        else
          await expect(pending).rejects.toThrow(
            mode === 'failure' || mode === 'common caller clear'
              ? 'second native page failed'
              : 'observation retired',
          );
      });
      expect(await lane.repository.getSyncCheckpoint(key)).toMatchObject({
        value: mode === 'replay' || two ? 'page-2' : 'page-1',
      });
      expect(await lane.repository.list('health_observation')).toHaveLength(
        two ? 5 : 4,
      );
      expect(notify).toHaveBeenCalledTimes(wakes ? 1 : 0);
      if (!wakes) {
        expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
        return;
      }
      expect(await screen.findByText('125 BPM')).toBeVisible();
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(2);
      expect(
        lane.queryWorkoutPeriodHeartRate.mock.calls[1]?.[0].workouts,
      ).toEqual(expect.arrayContaining([expect.objectContaining({ id: uid })]));
    } finally {
      unsubscribe();
      await view.unmount();
      await lane.close();
      replacement?.close();
    }
  },
);

test.each(['rolled back', 'metadata only', 'concrete deletion'] as const)(
  'no insert notification is emitted when there is no committed workout upsert (%s)',
  async mode => {
    const connection = openSqliteTestDatabase(':memory:');
    const lane = await setup(connection);
    const importEvent = jest.fn();
    const deleteEvent = jest.fn();
    const unsubscribe = subscribeWorkoutImportCommitted(importEvent);
    const stopDelete = subscribeLocalSourceDeletion(deleteEvent);
    try {
      if (mode === 'rolled back')
        await connection.database.execute(
          "CREATE TRIGGER fixture_rollback BEFORE INSERT ON health_observations BEGIN SELECT RAISE(ABORT,'rolled back'); END",
        );
      const pending = syncCommonObservationChanges({
        feature: 'workouts',
        repository: lane.repository,
        now: () => new Date().toISOString(),
        healthKit: healthKit([
          page({
            cursor: 'page-1',
            ...(mode === 'rolled back'
              ? { addedSamples: [healthKitSample('workouts', { id: uid })] }
              : {}),
            ...(mode === 'concrete deletion'
              ? { deletedSampleIds: [one] }
              : {}),
          }),
        ]),
      });
      if (mode === 'rolled back') {
        await expect(pending).rejects.toThrow('rolled back');
        expect(await lane.repository.getSyncCheckpoint(key)).toBeNull();
      } else await pending;
      expect(importEvent).not.toHaveBeenCalled();
      expect(deleteEvent).toHaveBeenCalledTimes(
        mode === 'concrete deletion' ? 1 : 0,
      );
      expect(await lane.repository.list('health_observation')).toHaveLength(
        mode === 'concrete deletion' ? 2 : 3,
      );
    } finally {
      unsubscribe();
      stopDelete();
      await lane.close();
    }
  },
);
