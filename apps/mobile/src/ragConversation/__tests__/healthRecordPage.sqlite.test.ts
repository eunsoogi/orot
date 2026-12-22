import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import {
  healthObservation,
  importedDoseEvent,
  medicationDefinition,
} from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import {
  firstHealthRecordPage,
  readHealthRecordPage,
  type HealthRecordPagePosition,
} from '../healthRecordPage';
import { applyHealthRecordRange } from '../healthRecordRange';

const custom = (from: string, to: string) =>
  applyHealthRecordRange({ kind: 'custom', from, to }, new Date(), 'UTC')!;
const all = applyHealthRecordRange({ kind: 'all' }, new Date(), 'UTC')!;

const derivedTypes = [
  ['restingHeartRate', 'resting_heart_rate'],
  ['walkingHeartRateAverage', 'walking_heart_rate_average'],
] as const;

async function readAll(database: SqlDatabase, first: HealthRecordPagePosition) {
  const pages: string[][] = [];
  let next: HealthRecordPagePosition | null = first;
  while (next) {
    const page: Awaited<ReturnType<typeof readHealthRecordPage>> =
      await readHealthRecordPage(database, next);
    pages.push(page.entries.map(({ record }) => record.id));
    next = page.next;
  }
  return pages;
}

test('merges every type newest first across pages without gaps or repeats', () =>
  withMigratedDatabase(async ({ database }) => {
    const repository = createRecordRepository(database);
    await repository.put(
      'medication_definition',
      medicationDefinition('medication-1', '2026-07-01T00:00:00Z'),
    );
    const expected: { id: string; at: number }[] = [];
    await repository.transaction(async writer => {
      for (let index = 0; index < 130; index++) {
        // Groups of three share one instant, so only the ID can order them.
        const at = Date.UTC(2026, 6, 1) + Math.floor(index / 3) * 60_000;
        const id = 'heart-' + String(index).padStart(3, '0');
        expected.push({ id, at });
        await writer.put(
          'health_observation',
          healthObservation(id, 'heart_rate', new Date(at).toISOString()),
        );
      }
      for (const [id, concept, at] of [
        ['old-mass', 'body_mass', '2026-06-30T00:00:00Z'],
        ['tie-steps', 'step_count', '2026-07-01T00:00:00Z'],
        ['manual', 'peak_flow', '2026-07-01T00:20:30Z'],
      ] as const) {
        expected.push({ id, at: Date.parse(at) });
        await writer.put(
          'health_observation',
          healthObservation(id, concept, at),
        );
      }
      expected.push({ id: 'dose', at: Date.parse('2026-07-01T00:10:30Z') });
      await writer.put(
        'dose_event',
        importedDoseEvent('dose', '2026-07-01T00:10:30Z', 'taken'),
      );
    });
    expected.sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1));
    const pages = await readAll(database, firstHealthRecordPage('all', all));
    expect(pages.map(page => page.length)).toEqual([50, 50, 34]);
    expect(pages.flat()).toEqual(expected.map(({ id }) => id));
  }));

test('applies exact inclusive dates and the chosen type', () =>
  withMigratedDatabase(async ({ database }) => {
    const repository = createRecordRepository(database);
    for (const [id, at] of [
      ['before', '2026-07-01T23:59:59.9999Z'],
      ['first', '2026-07-02T00:00:00Z'],
      ['last', '2026-07-03T23:59:59.9999Z'],
      ['offset', '2026-07-04T08:59:00+09:00'],
      ['after', '2026-07-04T00:00:00Z'],
    ] as const)
      await repository.put(
        'health_observation',
        healthObservation(id, 'body_mass', at),
      );
    await repository.put(
      'health_observation',
      healthObservation('steps', 'step_count', '2026-07-03T00:00:00Z'),
    );
    const range = custom('2026-07-02', '2026-07-03');
    expect(
      await readAll(database, firstHealthRecordPage('body_mass', range)),
    ).toEqual([['last', 'offset', 'first']]);
    expect(
      await readAll(database, firstHealthRecordPage('sleep', range)),
    ).toEqual([[]]);
  }));

test('offers Apple-derived heart rates as their own types and no stale row', () =>
  withMigratedDatabase(async ({ database }) => {
    const repository = createRecordRepository(database);
    const at = '2026-07-02T00:00:00Z';
    for (const [type, concept] of derivedTypes) {
      const record = healthObservation(`healthkit:${type}:one`, concept, at);
      await repository.put('health_observation', {
        ...record,
        value: { kind: 'quantity', amount: 60, unit: 'count/min' },
        provenance: { ...record.provenance, sourceRecordIds: ['one'] },
      });
    }
    for (const id of ['stale', 'current'])
      await repository.put(
        'health_observation',
        healthObservation(id, 'peak_flow', at),
      );
    await database.execute('PRAGMA foreign_keys = OFF');
    await database.execute('DROP TABLE transcript_artifact_staleness');
    await database.execute(
      'CREATE TABLE transcript_artifact_staleness (artifact_kind TEXT, artifact_id TEXT)',
    );
    await database.execute(
      "INSERT INTO transcript_artifact_staleness VALUES ('health_observation', 'stale')",
    );
    expect(await readAll(database, firstHealthRecordPage('all', all))).toEqual([
      ['current', ...derivedTypes.map(([type]) => `healthkit:${type}:one`)],
    ]);
    for (const [type, concept] of derivedTypes)
      expect(
        await readAll(database, firstHealthRecordPage(concept, all)),
      ).toEqual([[`healthkit:${type}:one`]]);
    for (const category of ['heart_rate', 'other'] as const)
      expect(
        (await readAll(database, firstHealthRecordPage(category, all))).flat(),
      ).toEqual(category === 'other' ? ['current'] : []);
  }));

test('every page seeks an existing index and sorts nothing', () =>
  withMigratedDatabase(async ({ database }) => {
    const plans: string[] = [];
    let largest = 0;
    const traced: SqlDatabase = {
      transaction: work => database.transaction(work),
      async execute(query, parameters) {
        if (/FROM (health_observations|dose_events)/u.test(query)) {
          const { rows } = await database.execute(
            'EXPLAIN QUERY PLAN ' + query,
            parameters,
          );
          plans.push(rows.map(row => String(row.detail)).join('; '));
        }
        const result = await database.execute(query, parameters);
        largest = Math.max(largest, result.rows.length);
        return result;
      },
    };
    const repository = createRecordRepository(database);
    await repository.transaction(async writer => {
      for (let index = 0; index < 400; index++)
        await writer.put(
          'health_observation',
          healthObservation(
            'dense-' + index,
            'heart_rate',
            new Date(Date.UTC(2026, 6, 1) + index * 1000).toISOString(),
          ),
        );
    });
    const range = custom('2026-07-01', '2026-07-31');
    const first = await readHealthRecordPage(
      traced,
      firstHealthRecordPage('all', range),
    );
    await readHealthRecordPage(traced, first.next!);
    expect(plans).toHaveLength(11);
    // The Records screen reads the two derived types the same way: a seek by
    // type and time, then an order by ID among rows of one instant.
    const derived = plans.filter(plan => plan.includes('local_query'));
    expect(derived).toHaveLength(derivedTypes.length);
    for (const plan of plans) {
      expect(plan).toMatch(
        /SEARCH (health_observations|dose_events) USING INDEX \w*(library|local_query)\w*/u,
      );
      expect(plan.replace('TEMP B-TREE FOR LAST TERM', '')).not.toMatch(
        /SCAN|TEMP B-TREE/u,
      );
      if (!derived.includes(plan)) expect(plan).not.toMatch(/TEMP B-TREE/u);
    }
    // One extra row per bounded read only proves that another page exists.
    expect(largest).toBeLessThanOrEqual(101);
  }));
