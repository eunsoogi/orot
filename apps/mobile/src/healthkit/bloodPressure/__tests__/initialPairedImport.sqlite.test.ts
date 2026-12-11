import {
  createRecordRepository,
  runMigrations,
  type SqlDatabase,
} from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { completeCanonicalLocalStorageSetup } from '../../../storage/canonicalLocalStorageSetup';
import {
  applyBloodPressureChanges,
  BLOOD_PRESSURE_CHECKPOINT_KEY,
} from '../importChanges';
import { correlation, observationId } from '../testSupport';
import type { BloodPressureChangePage } from '../types';

const first = () => '2026-12-11T00:00:00.000Z';
const later = () => '2026-12-12T00:00:00.000Z';
const sample = (n: number, systolic = 120, diastolic = 80) =>
  correlation(
    '10000000-0000-4000-8000-' + n.toString(16).padStart(12, '0'),
    systolic,
    diastolic,
    new Date(Date.UTC(2020, 0, 1 + n)).toISOString(),
  );

const page = (
  addedSamples: BloodPressureChangePage['addedSamples'],
  cursor: string,
  deletedSampleIds: readonly string[] = [],
): BloodPressureChangePage => ({
  status: 'completed',
  availability: 'available',
  readAuthorization: 'notObservable',
  addedSamples,
  deletedSampleIds,
  cursor,
  hasMore: false,
});

async function openFixture() {
  const { database, close } = openSqliteTestDatabase(':memory:');
  let observe: ((sql: string) => void) | undefined;
  const observed: SqlDatabase = {
    execute: database.execute,
    async transaction(operation) {
      return database.transaction(transaction =>
        operation({
          ...transaction,
          execute(sql, parameters) {
            observe?.(sql.trim());
            return transaction.execute(sql, parameters);
          },
        }),
      );
    },
  };
  try {
    await runMigrations(observed);
    const repository = createRecordRepository(observed);
    await completeCanonicalLocalStorageSetup(observed, repository, () => true);
    return {
      close,
      database: observed,
      repository,
      observe(next?: typeof observe) {
        observe = next;
      },
    };
  } catch (error) {
    close();
    throw error;
  }
}

test('persists 200 complete correlations in one insert without per-observation reads', async () => {
  const f = await openFixture();
  try {
    const snapshots = Array.from({ length: 200 }, (_, i) => sample(i));
    const fresh = page(snapshots, 'first-page');
    const statements: string[] = [];
    f.observe(sql => statements.push(sql));
    const start = performance.now();
    await expect(
      applyBloodPressureChanges(f.repository, fresh, null, first),
    ).resolves.toEqual({ upserted: 400, deleted: 0, cursorAdvanced: true });
    const elapsedMs = Math.round(performance.now() - start);
    f.observe();
    const count = (prefix: string) =>
      statements.filter(sql => sql.startsWith(prefix)).length;
    expect(count('SELECT payload_json FROM health_observations')).toBe(0);
    expect(count('SELECT 1 FROM json_each')).toBe(1);
    expect(count('INSERT INTO health_observations')).toBe(1);
    expect(statements.length).toBeLessThan(16);
    // Deterministic SQL counts are a regression limit, not a device time threshold.
    console.info('synthetic first blood-pressure page', {
      elapsedMs,
      statements: statements.length,
    });
    expect(await f.repository.list('health_observation')).toHaveLength(400);
    await expect(
      f.repository.getSyncCheckpoint(BLOOD_PRESSURE_CHECKPOINT_KEY),
    ).resolves.toMatchObject({ value: 'first-page' });
    await expect(
      applyBloodPressureChanges(f.repository, fresh, 'first-page', later),
    ).resolves.toEqual({ upserted: 0, deleted: 0, cursorAdvanced: false });
    await expect(
      f.repository.get(
        'health_observation',
        observationId(snapshots[0]!.id, 'diastolic'),
      ),
    ).resolves.toMatchObject({
      ingestedAt: first(),
      value: { kind: 'quantity', amount: 80, unit: 'mmHg' },
    });
  } finally {
    f.close();
  }
});

test('mixed updates preserve first ingest time and incomplete or deleted pairs retire only named components', async () => {
  const f = await openFixture();
  try {
    const a = sample(0);
    const b = sample(1);
    const c = sample(2);
    await applyBloodPressureChanges(
      f.repository,
      page([a, b], 'initial'),
      null,
      first,
    );
    await expect(
      applyBloodPressureChanges(
        f.repository,
        page([sample(0, 131, 87), c], 'mixed'),
        'initial',
        later,
      ),
    ).resolves.toEqual({ upserted: 4, deleted: 0, cursorAdvanced: true });
    const measure = (component: 'systolic' | 'diastolic') =>
      f.repository.get('health_observation', observationId(a.id, component));
    await expect(measure('systolic')).resolves.toMatchObject({
      ingestedAt: first(),
      value: { amount: 131 },
    });
    await expect(
      f.repository.get('health_observation', observationId(c.id, 'diastolic')),
    ).resolves.toMatchObject({ ingestedAt: later() });
    const changed = sample(0, 131, 87);
    const partial = { ...changed, components: [changed.components![0]!] };
    await expect(
      applyBloodPressureChanges(
        f.repository,
        page([partial], 'retired', [b.id]),
        'mixed',
        later,
      ),
    ).resolves.toEqual({ upserted: 0, deleted: 3, cursorAdvanced: true });
    await expect(measure('diastolic')).resolves.toBeNull();
    await expect(measure('systolic')).resolves.toMatchObject({
      ingestedAt: first(),
    });
    expect(await f.repository.list('health_observation')).toHaveLength(3);
  } finally {
    f.close();
  }
});

test('bad pairs and cursor write failure leave prior rows and cursor intact', async () => {
  const f = await openFixture();
  try {
    const existing = sample(0);
    const absent = sample(1);
    await applyBloodPressureChanges(
      f.repository,
      page([existing], 'initial'),
      null,
      first,
    );
    const duplicated = {
      ...absent,
      components: [absent.components![0]!, absent.components![0]!],
    };
    await expect(
      applyBloodPressureChanges(
        f.repository,
        page([duplicated], 'bad'),
        'initial',
        later,
      ),
    ).rejects.toThrow('duplicate');
    await f.database
      .execute(`CREATE TRIGGER reject_bp_cursor BEFORE UPDATE ON healthkit_sync_checkpoints
      WHEN NEW.value = 'fail'
      BEGIN SELECT RAISE(ABORT, 'synthetic cursor failure'); END`);
    await expect(
      applyBloodPressureChanges(
        f.repository,
        page([absent], 'fail'),
        'initial',
        later,
      ),
    ).rejects.toThrow('synthetic cursor failure');
    await expect(
      f.repository.getSyncCheckpoint(BLOOD_PRESSURE_CHECKPOINT_KEY),
    ).resolves.toMatchObject({ value: 'initial' });
    expect(
      (await f.repository.list('health_observation')).map(row => row.id).sort(),
    ).toEqual([
      observationId(existing.id, 'diastolic'),
      observationId(existing.id, 'systolic'),
    ]);
  } finally {
    f.close();
  }
});
