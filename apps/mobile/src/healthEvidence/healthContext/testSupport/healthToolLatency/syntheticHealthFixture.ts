import { parseRecord, runMigrations } from '@orot/storage';
import type { RecordKind, SqlDatabase } from '@orot/storage';
import { ensureHealthContextGeneration } from '../../generation';
import {
  SYNTHETIC_HEALTH_DENSITY as density,
  SYNTHETIC_HEALTH_END_AT,
  seeded,
  syntheticDose,
  syntheticMedication,
  syntheticObservation as observation,
  syntheticQuantity as quantity,
  syntheticSleepStage as sleepStage,
  syntheticSymptom,
  type SyntheticRecord,
} from './syntheticHealthShapes';

/** Synthetic records only. The same size always produces the same rows from a
 * fixed seed; no real health record is read or derived. */
const DAY = 86_400_000;
const HOUR = 3_600_000;
const MINUTE = 60_000;
const INSERT_BATCH = 5_000;
const TABLES = {
  health_observation: 'health_observations',
  medication_definition: 'medication_definitions',
  dose_event: 'dose_events',
  symptom_entry: 'symptom_entries',
} as const satisfies Partial<Record<RecordKind, string>>;
type FixtureKind = keyof typeof TABLES;
/** Stored columns: id, effective_at, recorded_at, ingested_at, payload_json. */
type Row = [FixtureKind, string, string | null, string | null, string, string];
export type SyntheticHealthRowCounts = Readonly<Record<string, number>>;

/** Every record of one size, in insertion order. The history is `days` whole
 * 24-hour blocks ending at the fixed end instant, so the first and last local
 * New York days are partial. parseRecord validates one record of each shape. */
export function syntheticHealthRecords(days: number): Row[] {
  if (!Number.isSafeInteger(days) || days < 1)
    throw new RangeError('Synthetic history needs at least one day.');
  const random = seeded(20_261_120 + days);
  const rows: Row[] = [];
  const checked = new Set<string>();
  const add = (kind: FixtureKind, shape: string, record: SyntheticRecord) => {
    if (!checked.has(shape)) {
      parseRecord(kind, record as never);
      checked.add(shape);
    }
    rows.push([
      kind,
      record.id,
      (record.effectiveAt as string | undefined) ?? null,
      (record.recordedAt as string | undefined) ?? null,
      record.ingestedAt,
      JSON.stringify(record),
    ]);
  };
  const first = Date.parse(SYNTHETIC_HEALTH_END_AT) - days * DAY;
  for (let index = 0; index < density.medicationDefinitions; index++)
    add(
      'medication_definition',
      'medication',
      syntheticMedication(index, first),
    );
  for (let day = 0; day < days; day++) {
    const start = first + day * DAY;
    // Samples spread evenly over the day with a random offset in each slot.
    const slot = (count: number, index: number) =>
      start + Math.floor(((index + random()) * DAY) / count);
    for (let i = 0; i < density.heartRatePerDay; i++) {
      const at = slot(density.heartRatePerDay, i);
      const bpm = 55 + Math.floor(random() * 90);
      // Two sensors; every 25th sample is a 5-second interval, not an instant.
      const stop = i % 25 ? at : at + 5_000;
      add(
        'health_observation',
        'heart',
        observation(
          'heartRate',
          `hr-${day}-${i}`,
          (i % 2) as 0 | 1,
          at,
          stop,
          quantity('heart_rate', bpm, 'count/min'),
        ),
      );
    }
    for (let i = 0; i < density.stepsPerDay; i++) {
      const at = slot(density.stepsPerDay, i);
      const steps = Math.floor(random() * 120);
      add(
        'health_observation',
        'steps',
        observation(
          'steps',
          `steps-${day}-${i}`,
          i % 3 ? 0 : 1,
          at,
          at + MINUTE,
          quantity('step_count', steps, 'count'),
        ),
      );
    }
    const workout = start + 10 * HOUR + Math.floor(random() * HOUR);
    add(
      'health_observation',
      'workout',
      observation(
        'workouts',
        `workout-${day}`,
        0,
        workout,
        workout + 40 * MINUTE,
        {
          ...quantity('workout_duration', 40, 'min'),
          workout: { activityType: 37, activityName: 'running' },
        },
      ),
    );
    const mass = start + 2 * HOUR;
    const kg = Math.round((70 + random() * 3) * 10) / 10;
    add(
      'health_observation',
      'mass',
      observation(
        'bodyMass',
        `mass-${day}`,
        1,
        mass,
        mass,
        quantity('body_mass', kg, 'kg'),
      ),
    );
    // One night: core, deep, REM, a short awake gap and core, inside a phone in-bed interval.
    const bed = start + 4 * HOUR + Math.floor(random() * 30 * MINUTE);
    let at = bed;
    for (const [stage, minutes] of [
      ['3', 90],
      ['4', 60],
      ['5', 75],
      ['2', 10],
      ['3', 120],
    ] as const) {
      add(
        'health_observation',
        'sleep',
        observation(
          'sleep',
          `sleep-${day}-${at}`,
          0,
          at,
          at + minutes * MINUTE,
          sleepStage(stage),
        ),
      );
      at += minutes * MINUTE;
    }
    add(
      'health_observation',
      'sleep',
      observation(
        'sleep',
        `bed-${day}`,
        1,
        bed - 15 * MINUTE,
        at + 10 * MINUTE,
        sleepStage('0'),
      ),
    );
    for (let index = 0; index < density.doseEventsPerDay; index++)
      add(
        'dose_event',
        'dose',
        syntheticDose(
          day,
          index,
          start + (13 + index * 8) * HOUR,
          random() < 0.9,
        ),
      );
    if (day % density.symptomEveryDays === 0)
      add('symptom_entry', 'symptom', syntheticSymptom(day, start + 15 * HOUR));
  }
  return rows;
}

/** Install the protected schema, insert one synthetic size in bounded batches,
 * then install the health-context catalog and indexes, as an existing install
 * that upgraded after importing its history would have them. */
export async function buildSyntheticHealthDatabase(
  database: SqlDatabase,
  days: number,
): Promise<SyntheticHealthRowCounts> {
  await database.execute('PRAGMA journal_mode = WAL');
  await runMigrations(database);
  const rows = syntheticHealthRecords(days);
  const counts: Record<string, number> = {};
  await database.transaction(async tx => {
    for (const [kind, table] of Object.entries(TABLES)) {
      const own = rows.filter(row => row[0] === kind).map(row => row.slice(1));
      counts[table] = own.length;
      // The payload is bound as text, so stored JSON stays byte-identical.
      for (let offset = 0; offset < own.length; offset += INSERT_BATCH)
        await tx.execute(
          `INSERT INTO ${table} (id, effective_at, recorded_at, ingested_at, payload_json)
          SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'),
            json_extract(value, '$[3]'), json_extract(value, '$[4]') FROM json_each(?)`,
          [JSON.stringify(own.slice(offset, offset + INSERT_BATCH))],
        );
    }
  });
  await ensureHealthContextGeneration(database);
  return counts;
}
