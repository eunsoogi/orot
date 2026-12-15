import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { syncCommonObservationChanges } from '../commonObservations/sync';
import { healthKitSample } from '../commonObservations/testSupport';
import {
  healthKit,
  observedAt,
  page,
} from '../commonObservations/testSupport/sync';
import { healthKitSampleChangesCheckpointKey } from '../sampleChangesCheckpoint';

// Jest provides these Node helpers without adding Node types to the iOS app.
const { mkdtempSync, rmSync } = require('node:fs') as {
  mkdtempSync(prefix: string): string;
  rmSync(path: string, options: { recursive: boolean; force: boolean }): void;
};
const { tmpdir } = require('node:os') as { tmpdir(): string };
const { join } = require('node:path') as { join(...parts: string[]): string };

test('resumes third-party workout import from the committed cursor after reopening SQLite', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'workout-import-reopen-'));
  const path = join(directory, 'synthetic.sqlite');
  let connection: ReturnType<typeof openSqliteTestDatabase> | undefined =
    openSqliteTestDatabase(path);
  const apple = healthKitSample('workouts', {
    id: 'AAAAAAAA-1111-4111-8111-111111111111',
    sourceIdentifier: 'com.apple.Health',
  });
  const external = healthKitSample('workouts', {
    id: 'BBBBBBBB-2222-4222-8222-222222222222',
    sourceIdentifier: 'org.example.synthetic.outdoor',
    sourceName: 'Synthetic external source',
    startDate: '2035-01-02T22:30:00.125Z',
    endDate: '2035-01-03T00:30:00.875Z',
    value: 43.5,
  });
  const later = {
    ...external,
    id: 'CCCCCCCC-3333-4333-8333-333333333333',
    sourceIdentifier: 'org.example.synthetic.studio',
  };
  const initialCursor = 'persisted-workout-checkpoint';
  const completedCursor = 'resumed-workout-checkpoint';
  const checkpoint = healthKitSampleChangesCheckpointKey(
    'workouts',
    'workouts',
  );
  const recordId = (id: string) => 'healthkit:workouts:' + id;
  const sync = (
    repository: ReturnType<typeof createRecordRepository>,
    bridge: ReturnType<typeof healthKit>,
  ) =>
    syncCommonObservationChanges({
      feature: 'workouts',
      healthKit: bridge,
      repository,
      now: () => observedAt,
      permissionPreviouslyRequested: true,
    });

  try {
    const database = guardedNativeDatabase(connection.database);
    await runMigrations(database);
    const initial = createRecordRepository(database);
    const interrupted = healthKit([]);
    const lostAccess = new Error(
      'Synthetic transport interrupted before next page',
    );
    const interruptedQueries = jest.mocked(interrupted.querySampleChanges);
    interruptedQueries
      .mockResolvedValueOnce(
        page({
          addedSamples: [apple, external],
          cursor: initialCursor,
          hasMore: true,
        }),
      )
      .mockRejectedValueOnce(lostAccess);
    // This is an ordinary interrupted read with a valid cursor, not anchor recovery.
    await expect(sync(initial, interrupted)).rejects.toBe(lostAccess);
    expect(
      interruptedQueries.mock.calls.map(([request]) => request.cursor),
    ).toEqual([null, initialCursor]);
    connection.close();
    connection = undefined;
    connection = openSqliteTestDatabase(path);

    const reopened = createRecordRepository(
      guardedNativeDatabase(connection.database),
    );
    expect(await reopened.getSyncCheckpoint(checkpoint)).toMatchObject({
      value: initialCursor,
    });
    const read = (id: string) =>
      reopened.get('health_observation', recordId(id));
    const savedExternal = await read(external.id);
    expect(savedExternal).toMatchObject({
      effectiveAt: external.startDate,
      endedAt: external.endDate,
      value: { amount: 43.5, unit: 'min' },
      provenance: {
        sourceRecordIds: [external.id],
        source: { sourceIdentifier: external.sourceIdentifier },
      },
    });
    expect(await read(later.id)).toBeNull();

    const resumed = healthKit([
      page({ addedSamples: [external, later], cursor: completedCursor }),
      page({
        deletedSampleIds: [external.id],
        cursor: 'next-workout-checkpoint',
      }),
    ]);
    await expect(sync(reopened, resumed)).resolves.toMatchObject({
      upserted: 1,
    });
    expect(await read(external.id)).toEqual(savedExternal);
    expect(await read(later.id)).toMatchObject({
      provenance: { source: { sourceIdentifier: later.sourceIdentifier } },
    });
    await expect(sync(reopened, resumed)).resolves.toMatchObject({
      deleted: 1,
    });
    expect(
      jest
        .mocked(resumed.querySampleChanges)
        .mock.calls.map(([request]) => request.cursor),
    ).toEqual([initialCursor, completedCursor]);
    expect(resumed.requestReadAuthorization).not.toHaveBeenCalled();
    expect(await read(external.id)).toBeNull();
    expect(await read(apple.id)).not.toBeNull();
    expect(await read(later.id)).not.toBeNull();
    expect(await reopened.getSyncCheckpoint(checkpoint)).toMatchObject({
      value: 'next-workout-checkpoint',
    });
  } finally {
    connection?.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
