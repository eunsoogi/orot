import { createRecordRepository } from '@orot/storage';
import { prepareBorrowedDatabase } from '../../../../test-support/withMigratedDatabase';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  notifyLocalDataCleared,
  subscribeLocalSourceDeletion,
} from '../../../storage/localDataClearEvents';
import { healthKitSampleChangesCheckpointKey } from '../../sampleChangesCheckpoint';
import { createWorkoutCommitAuthority } from '../../workoutAnchoredObservation';
import { subscribeWorkoutImportCommitted } from '../../workoutImportEvents';
import {
  mapCommonObservationSample,
  toCommonObservationRecord,
} from '../mapper';
import { syncCommonObservationChanges } from '../sync';
import { healthKitSample } from '../testSupport';
import { healthKit, page } from '../testSupport/sync';

const stored = 'B09CB262-D06E-485C-A600-BEEA45828A97';
const added = '22334455-6677-4222-8222-222222222222';
const another = '33445566-7788-4333-8333-333333333333';
const key = healthKitSampleChangesCheckpointKey('workouts', 'workouts');
const now = () => '2026-10-14T00:00:00.000Z';

async function open() {
  const connection = openSqliteTestDatabase(':memory:');
  await prepareBorrowedDatabase(connection.database);
  const repository = createRecordRepository(connection.database);
  const mapped = mapCommonObservationSample(
    'workouts',
    healthKitSample('workouts', { id: stored }),
  );
  if (mapped.status !== 'mapped') throw new Error('Broken synthetic workout.');
  await repository.put(
    'health_observation',
    toCommonObservationRecord(mapped.observation, now()),
  );
  const notify = jest.fn();
  const unsubscribe = subscribeWorkoutImportCommitted(notify);
  return {
    connection,
    repository,
    notify,
    close() {
      unsubscribe();
      return connection.close();
    },
  };
}

test.each([
  ['failure', 1],
  ['cancel', 1],
  ['replay', 1],
  ['two distinct commits', 1],
  ['no authority', 0],
  ['owner replaced', 0],
  ['store cleared', 0],
  ['common caller clear', 0],
  ['unreadable authority', 0],
  ['unknown authority null', 0],
  ['unknown authority undefined', 0],
] as const)(
  'announces a committed workout page only with current authority (%s)',
  async (mode, wakes) => {
    const lane = await open();
    const authority = createWorkoutCommitAuthority();
    let ownerCurrent = true;
    const receipt = authority.capture(() => {
      if (mode === 'unreadable authority') throw new Error('authority failed');
      if (mode === 'unknown authority null') return null as unknown as boolean;
      if (mode === 'unknown authority undefined')
        return undefined as unknown as boolean;
      return ownerCurrent;
    });
    const sample = healthKitSample('workouts', { id: added });
    const two = mode === 'two distinct commits';
    const completes = mode === 'replay' || two;
    const failure = mode === 'failure' || mode === 'common caller clear';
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
        if (failure) throw new Error('second native page failed');
        if (!completes) current = false;
        if (mode === 'owner replaced') ownerCurrent = false;
        if (mode === 'store cleared') authority.retire();
        return page({
          cursor: 'page-2',
          addedSamples: [two ? { ...sample, id: another } : sample],
        });
      });
    try {
      const pending = syncCommonObservationChanges({
        feature: 'workouts',
        healthKit: fixture,
        repository: lane.repository,
        now,
        ...(mode === 'common caller clear'
          ? {}
          : { operationCurrent: () => current }),
        ...(mode === 'no authority' || failure || completes
          ? {}
          : { committedWorkoutOwnerCurrent: receipt }),
      });
      if (completes)
        await expect(pending).resolves.toMatchObject({
          upserted: two ? 2 : 1,
        });
      else
        await expect(pending).rejects.toThrow(
          failure ? 'second native page failed' : 'observation retired',
        );
      expect(await lane.repository.getSyncCheckpoint(key)).toMatchObject({
        value: completes ? 'page-2' : 'page-1',
      });
      expect(await lane.repository.list('health_observation')).toHaveLength(
        two ? 3 : 2,
      );
      expect(lane.notify).toHaveBeenCalledTimes(wakes);
    } finally {
      await lane.close();
    }
  },
);

test.each(['rolled back', 'metadata only', 'concrete deletion'] as const)(
  'no insert notification is emitted when there is no committed workout upsert (%s)',
  async mode => {
    const lane = await open();
    const deleted = jest.fn();
    const stopDelete = subscribeLocalSourceDeletion(deleted);
    try {
      if (mode === 'rolled back')
        await lane.connection.database.execute(
          "CREATE TRIGGER fixture_rollback BEFORE INSERT ON health_observations BEGIN SELECT RAISE(ABORT,'rolled back'); END",
        );
      const pending = syncCommonObservationChanges({
        feature: 'workouts',
        repository: lane.repository,
        now,
        healthKit: healthKit([
          page({
            cursor: 'page-1',
            ...(mode === 'rolled back'
              ? { addedSamples: [healthKitSample('workouts', { id: added })] }
              : {}),
            ...(mode === 'concrete deletion'
              ? { deletedSampleIds: [stored] }
              : {}),
          }),
        ]),
      });
      if (mode === 'rolled back') {
        await expect(pending).rejects.toThrow('rolled back');
        expect(await lane.repository.getSyncCheckpoint(key)).toBeNull();
      } else await pending;
      expect(lane.notify).not.toHaveBeenCalled();
      expect(deleted).toHaveBeenCalledTimes(
        mode === 'concrete deletion' ? 1 : 0,
      );
      expect(await lane.repository.list('health_observation')).toHaveLength(
        mode === 'concrete deletion' ? 0 : 1,
      );
    } finally {
      stopDelete();
      await lane.close();
    }
  },
);
