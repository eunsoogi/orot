import {
  createRecordRepository,
  runMigrations,
  type SqlExecutor,
} from '@orot/storage';
import type { HealthObservation } from '@orot/domain';
import { healthObservation } from '../../../../../../packages/storage/__tests__/localQueryTestSupport';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { ensureHealthContextGeneration } from '../generation';
import { fillHealthQuantityDayTotals } from '../quantityDayFill';
import { readHealthQuantityContext } from '../quantityQuery';
import { healthContextDays } from '../window';
import type { HealthContextWindow } from '../types';

export const timeZone = 'America/New_York';
export const now = '2026-03-20T12:00:00.000Z';
export const window = {
  fromInclusive: '2026-03-01T13:37:00.0004Z',
  toExclusive: now,
  timeZone,
  dataAvailableThrough: now,
};
export const fillOptions = {
  timeZone,
  now,
  yieldBetweenBatches: async () => {},
};

export function observation(
  id: string,
  at: string,
  amount: number,
  concept = 'heart_rate',
  sensor = 'watch',
  ingestedAt = '2026-03-18T00:00:00.000Z',
): HealthObservation {
  const base = healthObservation(id, concept, at);
  const unit =
    concept === 'workout_duration'
      ? 'min'
      : base.value.kind === 'quantity'
        ? base.value.unit
        : 'count';
  return {
    ...base,
    ingestedAt,
    provenance: {
      ...base.provenance,
      source: {
        system: 'healthkit',
        sourceIdentifier: `com.example.synthetic.${sensor}`,
      },
    },
    value: { kind: 'quantity', amount, unit },
  };
}

/** Synthetic only. Include empty dates, a DST change, two sensors with tied
 * instants, and timestamps either side of midnight below millisecond precision. */
function* seedRecords() {
  for (let day = 0; day < 14; day++) {
    const iso = (hour: number) =>
      new Date(Date.UTC(2026, 2, day + 1, hour)).toISOString();
    for (let i = 0; i < 9; i++)
      yield observation(
        `hr-${day}-${i}`,
        iso(i * 2),
        60.1 + i * 0.37 + day * 0.013,
      );
    yield observation(`phone-${day}-a`, iso(10), 71, 'heart_rate', 'phone');
    yield observation(`phone-${day}-b`, iso(10), 73, 'heart_rate', 'phone');
    yield observation(`step-${day}`, iso(6), 1200 + day, 'step_count', 'phone');
    yield observation(`step-${day}-b`, iso(15), 800.5, 'step_count', 'phone');
    yield observation(`watch-${day}`, iso(15), 300, 'step_count');
    yield observation(`mass-${day}`, iso(8), 70.123 + day / 7, 'weight');
    yield observation(
      `systolic-${day}`,
      iso(9),
      118,
      'blood_pressure_systolic',
    );
    yield observation(
      `diastolic-${day}`,
      iso(9),
      79.5,
      'blood_pressure_diastolic',
    );
    yield observation(`workout-${day}`, iso(11), 31.25, 'workout_duration');
    yield observation(
      `healthkit:restingHeartRate:${day}`,
      iso(12),
      55,
      'resting_heart_rate',
    );
  }
  yield observation('before', '2026-03-04T04:59:59.9999Z', 88.8);
  yield observation('edge', '2026-03-04T05:00:00.0001Z', 77.7);
  yield observation(
    'late',
    '2026-03-05T15:00:00Z',
    99.9,
    'heart_rate',
    'watch',
    '2026-03-19T00:00:00.0001Z',
  );
  // These would reveal a change in accumulation order.
  for (const [i, value] of [1e21, 0.25, -1e21, 0.5].entries())
    yield observation(
      `sum-${i}`,
      `2026-03-08T18:0${i}:00Z`,
      value,
      'body_mass',
      'scale',
    );
}

export async function quantityFixture(preinstalled = true, path = ':memory:') {
  const f = openSqliteTestDatabase(path);
  await runMigrations(f.database);
  if (preinstalled) await f.database.transaction(ensureHealthContextGeneration);
  const records = createRecordRepository(f.database);
  await records.transaction(async writer => {
    for (const record of seedRecords())
      await writer.put('health_observation', record);
  });
  const count = async (sql: string) =>
    (await f.database.execute(`SELECT count(*) AS n FROM ${sql}`)).rows[0]!.n;
  return {
    ...f,
    records,
    count,
    fill: () => fillHealthQuantityDayTotals(f.database, fillOptions),
  };
}

/** Compare the original uncached statement with the protected read on the
 * same rows, including group order and the serialized numeric values. */
export async function expectRawParity(
  database: SqlExecutor,
  period: HealthContextWindow = window,
) {
  const days = healthContextDays(period);
  for (const family of ['measurements', 'activity', 'all'] as const) {
    const args = [
      database,
      days,
      undefined,
      family,
      period.dataAvailableThrough,
    ] as const;
    const raw = await readHealthQuantityContext(...args);
    const stored = await readHealthQuantityContext(...args, false, undefined, {
      timeZone: period.timeZone,
    });
    expect(JSON.stringify(stored)).toBe(JSON.stringify(raw));
  }
}
