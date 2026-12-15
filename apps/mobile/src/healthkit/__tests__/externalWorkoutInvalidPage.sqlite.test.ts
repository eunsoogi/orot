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

test('retries a rejected third-party workout page without losing earlier records or its checkpoint', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'workout-invalid-page-'));
  const path = join(directory, 'synthetic.sqlite');
  let connection: ReturnType<typeof openSqliteTestDatabase> | undefined =
    openSqliteTestDatabase(path);
  const apple = healthKitSample('workouts', {
    id: 'AAAAAAAA-1111-4111-8111-111111111111',
    sourceIdentifier: 'com.apple.Health',
  });
  const external = healthKitSample('workouts', {
    id: 'BBBBBBBB-2222-4222-8222-222222222222',
    sourceIdentifier: 'org.example.synthetic.trainer',
    value: 32,
  });
  const unsupported = healthKitSample('workouts', {
    id: 'CCCCCCCC-3333-4333-8333-333333333333',
    sourceIdentifier: 'org.example.synthetic.studio',
    value: -1,
  });
  const checkpoint = healthKitSampleChangesCheckpointKey(
    'workouts',
    'workouts',
  );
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
  const read = (
    repository: ReturnType<typeof createRecordRepository>,
    id: string,
  ) => repository.get('health_observation', 'healthkit:workouts:' + id);

  try {
    const database = guardedNativeDatabase(connection.database);
    await runMigrations(database);
    const initial = createRecordRepository(database);
    const rejected = healthKit([
      page({ addedSamples: [apple], cursor: 'committed', hasMore: true }),
      page({
        addedSamples: [external, unsupported],
        deletedSampleIds: [apple.id],
        cursor: 'skipped',
      }),
    ]);
    // The rejected page contains both a valid external addition and a deletion.
    // Neither may commit independently of the page that carries the malformed sample.
    await expect(sync(initial, rejected)).resolves.toMatchObject({
      status: 'partial',
      upserted: 1,
      deleted: 0,
      skipped: 1,
    });
    connection.close();
    connection = undefined;
    connection = openSqliteTestDatabase(path);
    const reopened = createRecordRepository(
      guardedNativeDatabase(connection.database),
    );
    expect(await reopened.getSyncCheckpoint(checkpoint)).toMatchObject({
      value: 'committed',
    });
    expect(await read(reopened, apple.id)).not.toBeNull();
    expect(await read(reopened, external.id)).toBeNull();
    expect(await read(reopened, unsupported.id)).toBeNull();

    const corrected = healthKit([
      page({
        addedSamples: [external, { ...unsupported, value: 21 }],
        deletedSampleIds: [apple.id],
        cursor: 'recovered',
      }),
    ]);
    await expect(sync(reopened, corrected)).resolves.toMatchObject({
      upserted: 2,
      deleted: 1,
      skipped: 0,
    });
    expect(
      jest
        .mocked(corrected.querySampleChanges)
        .mock.calls.map(([request]) => request.cursor),
    ).toEqual(['committed']);
    expect(corrected.requestReadAuthorization).not.toHaveBeenCalled();
    expect(await read(reopened, apple.id)).toBeNull();
    for (const sample of [external, unsupported]) {
      expect(await read(reopened, sample.id)).toMatchObject({
        provenance: { source: { sourceIdentifier: sample.sourceIdentifier } },
      });
    }
    expect(await reopened.getSyncCheckpoint(checkpoint)).toMatchObject({
      value: 'recovered',
    });
  } finally {
    connection?.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
