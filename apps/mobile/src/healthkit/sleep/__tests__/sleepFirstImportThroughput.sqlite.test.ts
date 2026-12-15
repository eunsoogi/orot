import { createRecordRepository, runMigrations } from '@orot/storage';
import { openOpSqliteFileQueue } from '../../../../test-support/opSqliteFileQueueFixture';
import { completeCanonicalLocalStorageSetup } from '../../../storage/canonicalLocalStorageSetup';
import { guardedNativeDatabase } from '../../../storage/protectedReadEpoch';
import { SLEEP_SAMPLE_CHECKPOINT_KEY, syncHealthKitSleep } from '../importer';
import type { SleepHealthKitClient } from '../importer';
import {
  page,
  sample,
  sleepRecordId,
  storedSample,
} from '../testSupport/sleepImporterFixtures';
import type { HealthKitNativeModule } from '../../types';

const total = 401;
const now = () => '2026-10-05T10:00:00.000Z';
const sampleAt = (index: number) => {
  const start = Date.UTC(2021, 0, 1) + index * 15 * 60_000;
  return sample(
    '00000000-0000-4000-8000-' + index.toString(16).padStart(12, '0'),
    {
      startDate: new Date(start).toISOString(),
      endDate: new Date(start + 15 * 60_000).toISOString(),
    },
  );
};

test('first Sleep import commits each complete page, resumes, and limits SQLite statements', async () => {
  const fixture = openOpSqliteFileQueue();
  const database = guardedNativeDatabase(fixture.database);
  try {
    await runMigrations(database);
    const repository = createRecordRepository(database);
    await completeCanonicalLocalStorageSetup(database, repository, () => true);
    const metrics = {
      primaryKeyReads: 0,
      rowInserts: 0,
      statements: 0,
      sqlMs: 0,
    };
    fixture.observeWorker((sql, elapsed) => {
      metrics.statements++;
      metrics.sqlMs += elapsed;
      if (sql.startsWith('SELECT payload_json FROM health_observations'))
        metrics.primaryKeyReads++;
      if (sql.startsWith('INSERT INTO health_observations'))
        metrics.rowInserts++;
    });
    const readFrom: (string | null)[] = [];
    let interrupted = true;
    const healthKit: SleepHealthKitClient = {
      querySampleChanges: (async ({
        cursor,
        limit,
      }: Parameters<HealthKitNativeModule['querySampleChanges']>[0]) => {
        expect(limit).toBe(200);
        readFrom.push(cursor);
        const offset = Number(cursor ?? 0);
        if (interrupted && offset === 200)
          throw new Error('Interrupted native source');
        const next = Math.min(offset + limit, total);
        return page(
          Array.from({ length: next - offset }, (_, i) => sampleAt(offset + i)),
          String(next),
          [],
          next < total,
        );
      }) as HealthKitNativeModule['querySampleChanges'],
    };
    const run = () => syncHealthKitSleep({ healthKit, repository, now });
    const began = performance.now();
    await expect(run()).rejects.toThrow('Interrupted native source');
    await expect(
      repository.getSyncCheckpoint(SLEEP_SAMPLE_CHECKPOINT_KEY),
    ).resolves.toMatchObject({ value: '200' });
    interrupted = false;
    await expect(run()).resolves.toMatchObject({
      status: 'completed',
      upserted: 201,
    });
    const wallMs = Math.round(performance.now() - began);
    fixture.observeWorker();
    expect(readFrom).toEqual([null, '200', '200', '400']);
    await expect(
      repository.getSyncCheckpoint(SLEEP_SAMPLE_CHECKPOINT_KEY),
    ).resolves.toMatchObject({ value: String(total) });
    expect(
      (
        await database.execute(
          'SELECT count(*) AS count FROM health_observations',
        )
      ).rows,
    ).toEqual([{ count: total }]);
    const first = sampleAt(0);
    await expect(
      repository.get('health_observation', sleepRecordId(first.id)),
    ).resolves.toEqual({
      ...storedSample(first),
      ingestedAt: now(),
    });
    console.info('synthetic first Sleep import', {
      pages: readFrom.length,
      wallMs,
      ...metrics,
      sqlMs: Math.round(metrics.sqlMs),
    });
    expect(metrics.primaryKeyReads).toBe(1);
    expect(metrics.rowInserts).toBe(3);
    expect(metrics.statements).toBeLessThan(50);
  } finally {
    await fixture.close();
  }
}, 30_000);

test('retains the previous Sleep cursor and existing rows if an absent page cannot insert every row', async () => {
  const fixture = openOpSqliteFileQueue();
  const database = guardedNativeDatabase(fixture.database);
  const runPage = (
    repository: ReturnType<typeof createRecordRepository>,
    snapshots: ReturnType<typeof sample>[],
    cursor: string,
  ) =>
    syncHealthKitSleep({
      repository,
      now,
      healthKit: {
        querySampleChanges: (async () =>
          page(
            snapshots,
            cursor,
          )) as SleepHealthKitClient['querySampleChanges'],
      },
    });
  try {
    await runMigrations(database);
    const repository = createRecordRepository(database);
    await completeCanonicalLocalStorageSetup(database, repository, () => true);
    const existing = sampleAt(0);
    await repository.put('health_observation', storedSample(existing));
    const mixed = await runPage(repository, [existing, sampleAt(1)], 'stable');
    expect(mixed.upserted).toBe(1);
    await expect(
      repository.get('health_observation', sleepRecordId(existing.id)),
    ).resolves.toEqual(storedSample(existing));
    const unwritten = sampleAt(3);
    await database.execute(`CREATE TRIGGER ignore_sample BEFORE INSERT ON health_observations
      WHEN NEW.id = '${sleepRecordId(unwritten.id)}'
      BEGIN SELECT RAISE(IGNORE); END`);
    await expect(
      runPage(repository, [sampleAt(2), unwritten], 'broken'),
    ).rejects.toThrow('did not insert every absent observation');
    await expect(
      repository.getSyncCheckpoint(SLEEP_SAMPLE_CHECKPOINT_KEY),
    ).resolves.toMatchObject({ value: 'stable' });
    await expect(
      repository.get('health_observation', sleepRecordId(sampleAt(2).id)),
    ).resolves.toBeNull();
    await expect(
      repository.get('health_observation', sleepRecordId(unwritten.id)),
    ).resolves.toBeNull();
    await expect(
      repository.get('health_observation', sleepRecordId(sampleAt(1).id)),
    ).resolves.not.toBeNull();
  } finally {
    await fixture.close();
  }
});
