import {
  createRecordRepository,
  insertAbsentHealthObservations as batch,
  runMigrations,
} from '@orot/storage';
import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import { completeCanonicalLocalStorageSetup } from '../../storage/canonicalLocalStorageSetup';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { commitObservedCommonPage } from '../commonObservations/commitObservedCommonPage';
import {
  mapCommonObservationSample,
  toCommonObservationRecord,
} from '../commonObservations/mapper';
import { syncCommonObservationChanges } from '../commonObservations/sync';
import { healthKitSample } from '../commonObservations/testSupport';
import { observedAt, page } from '../commonObservations/testSupport/sync';
import { healthKitSampleChangesCheckpointKey } from '../sampleChangesCheckpoint';
import type { HealthKitNativeModule } from '../types';

const feature = 'heartRate' as const;
const key = healthKitSampleChangesCheckpointKey(feature, feature);
const total = 1_201;
const pageOf = (offset: number, count: number) =>
  Array.from({ length: count }, (_, index) => {
    const sequence = offset + index;
    const uuid =
      '00000000-0000-4000-8000-' + sequence.toString(16).padStart(12, '0');
    const date = new Date(
      Date.UTC(2023, 0) + sequence * 15 * 60_000,
    ).toISOString();
    return healthKitSample(feature, {
      id: uuid,
      startDate: date,
      endDate: date,
    });
  });

test('imports a full synthetic heart history from a null anchor and resumes a durable partial page', async () => {
  const fixture = openOpSqliteFileQueue();
  const database = guardedNativeDatabase(fixture.database);
  try {
    await runMigrations(database);
    const repository = createRecordRepository(database);
    await completeCanonicalLocalStorageSetup(database, repository, () => true);
    const counts = { select: 0, insert: 0, total: 0, workerMs: 0 };
    fixture.observeWorker((sql, elapsed) => {
      counts.total++;
      counts.workerMs += elapsed;
      if (sql.startsWith('SELECT payload_json FROM health_observations'))
        counts.select++;
      if (sql.startsWith('INSERT INTO health_observations')) counts.insert++;
    });
    let rejectAt = 400;
    const readFrom: (string | null)[] = [];
    const limits = new Set<number>();
    const healthKit = {
      querySampleChanges: (async (
        request: Parameters<HealthKitNativeModule['querySampleChanges']>[0],
      ) => {
        const cursor = request.cursor ?? null;
        const offset = Number(cursor ?? 0);
        readFrom.push(cursor);
        limits.add(request.limit);
        if (offset === rejectAt) throw new Error('Interrupted native source');
        const count = Math.min(request.limit, total - offset);
        const next = offset + count;
        return page({
          addedSamples: pageOf(offset, count),
          cursor: String(next),
          hasMore: next < total,
        });
      }) as HealthKitNativeModule['querySampleChanges'],
    };
    const run = () =>
      syncCommonObservationChanges({
        feature,
        repository,
        healthKit,
        permissionPreviouslyRequested: true,
        now: () => observedAt,
      });
    const started = performance.now();
    await expect(run()).rejects.toThrow('Interrupted native source');
    expect((await repository.getSyncCheckpoint(key))?.value).toBe('400');
    rejectAt = -1;
    expect(await run()).toMatchObject({
      status: 'complete',
      upserted: total - 400,
    });
    fixture.observeWorker();
    expect(readFrom[0]).toBeNull();
    expect(readFrom.filter(value => value === '400')).toHaveLength(2);
    expect((await repository.getSyncCheckpoint(key))?.value).toBe(
      String(total),
    );
    const records = await database.execute(
      'SELECT count(*) AS count FROM health_observations',
    );
    expect(records.rows).toEqual([{ count: total }]);
    // The final one-sample page deliberately uses the existing typed writer.
    expect(counts.select).toBe(1);
    expect(counts.insert).toBe(7);
    expect(counts.total).toBeLessThan(100);
    // Relative timings and counts contain no sample values or identifiers.
    console.info('synthetic first HealthKit import', {
      pages: readFrom.length,
      limits: [...limits],
      wallMs: Math.round(performance.now() - started),
      ...counts,
      workerMs: Math.round(counts.workerMs),
    });
  } finally {
    await fixture.close();
  }
}, 30_000);

function toRecord(sample: ReturnType<typeof healthKitSample>) {
  const mapped = mapCommonObservationSample(feature, sample);
  if (mapped.status !== 'mapped') throw new Error('Invalid synthetic sample');
  return toCommonObservationRecord(mapped.observation, observedAt);
}

test('one native-maximum page of 500 inserts atomically and a later mixed page preserves existing rows', async () => {
  const fixture = openOpSqliteFileQueue();
  const database = guardedNativeDatabase(fixture.database);
  try {
    await runMigrations(database);
    const repository = createRecordRepository(database);
    await completeCanonicalLocalStorageSetup(database, repository, () => true);
    const initial = pageOf(0, 500).map(toRecord);
    const common = {
      repository,
      feature,
      deletedIds: new Set<string>(),
      checkpointKey: key,
      now: () => observedAt,
      assertCurrent: () => {},
    };
    let inserts = 0;
    fixture.observeWorker(sql => {
      if (sql.startsWith('INSERT INTO health_observations')) inserts++;
    });
    await expect(
      commitObservedCommonPage({
        ...common,
        candidates: initial,
        cursorToCommit: 'initial',
      }),
    ).resolves.toEqual({ upserted: 500, deleted: 0 });
    expect(inserts).toBe(1);
    const mixed = [
      { ...initial[0]!, ingestedAt: '2026-11-01T00:00:00.000Z' },
      ...pageOf(500, 2).map(toRecord),
    ];
    await expect(
      commitObservedCommonPage({
        ...common,
        candidates: mixed,
        cursorToCommit: 'mixed',
      }),
    ).resolves.toEqual({ upserted: 2, deleted: 0 });
    expect(inserts).toBe(2); // mixed page batches its two new rows in one insert
    const stored = await repository.get('health_observation', initial[0]!.id);
    expect(stored?.ingestedAt).toBe(observedAt);

    const malformed = pageOf(502, 2).map(toRecord);
    await expect(
      commitObservedCommonPage({
        ...common,
        candidates: [
          malformed[0]!,
          { ...malformed[1]!, ingestedAt: 'invalid date' },
        ],
        cursorToCommit: 'malformed',
      }),
    ).rejects.toThrow();
    expect(
      await repository.get('health_observation', malformed[0]!.id),
    ).toBeNull();
    expect((await repository.getSyncCheckpoint(key))?.value).toBe('mixed');

    const failed = pageOf(502, 2).map(toRecord);
    await database.execute(
      `CREATE TRIGGER abort_synthetic_page BEFORE INSERT ON health_observations
        WHEN NEW.id = '${failed[1]!.id}'
        BEGIN SELECT RAISE(ABORT, 'synthetic import rollback'); END`,
    );
    await expect(
      commitObservedCommonPage({
        ...common,
        candidates: failed,
        cursorToCommit: 'corrupt',
      }),
    ).rejects.toThrow('synthetic import rollback');
    expect(
      await repository.get('health_observation', failed[0]!.id),
    ).toBeNull();
    expect((await repository.getSyncCheckpoint(key))?.value).toBe('mixed');
    await database.execute('DROP TRIGGER abort_synthetic_page');
    await database.execute(
      `CREATE TRIGGER ignore_synthetic_page BEFORE INSERT ON health_observations
        WHEN NEW.id = '${failed[1]!.id}' BEGIN SELECT RAISE(IGNORE); END`,
    );
    await expect(
      commitObservedCommonPage({
        ...common,
        candidates: failed,
        cursorToCommit: 'partial',
      }),
    ).rejects.toThrow('did not insert every absent observation');
    expect(
      await repository.get('health_observation', failed[0]!.id),
    ).toBeNull();
    expect((await repository.getSyncCheckpoint(key))?.value).toBe('mixed');
  } finally {
    await fixture.close();
  }
});

// A page must stay atomic on SQLite builds with a 999-variable limit.
test('binds absent observations within budget and retains source timestamps', async () => {
  const fixture = openOpSqliteFileQueue();
  try {
    const db = fixture.database;
    await runMigrations(db);
    const direct = pageOf(0, 249).map(toRecord);
    const large = pageOf(249, 250).map(toRecord);
    const timed = pageOf(499, 2).map(toRecord);
    timed[1] = { ...timed[1]!, recordedAt: observedAt };
    const binds: number[] = [];
    fixture.observeWorker(sql => {
      if (sql.startsWith('INSERT INTO health_observations'))
        binds.push(sql.split('?').length - 1);
    });
    for (const rows of [direct, large, timed]) {
      await db.transaction(async tx => {
        expect(await batch(tx, rows, async () => {})).toBe(true);
      });
    }
    expect(binds).toEqual([996, 1, 1]);
    const { rows } = await db.execute(
      'SELECT recorded_at, payload_json FROM health_observations ORDER BY rowid',
    );
    const payloads = rows.map(r => JSON.parse(String(r.payload_json)));
    expect(payloads).toEqual([...direct, ...large, ...timed]);
    expect(rows[500]?.recorded_at).toBe(observedAt);
  } finally {
    await fixture.close();
  }
});
