import { localQueryTimestampKey, type RecordKind } from '@orot/storage';
import {
  healthObservation,
  importedDoseEvent,
  medicationDefinition,
} from '../../../../packages/storage/__tests__/localQueryTestSupport';
import {
  periodWindow,
  visitHealthFixture,
} from '../agent/visitQuestions/testSupport/healthContextFixture';
import { healthPeriodDeletionGuards } from '../storage/healthPeriodDependencies';
import { commitHealthKitChanges } from '../healthkit/commitHealthKitChanges';
import { removedRecord } from '../storage/localDataClearEvents';
import {
  deletedRowTouchesPeriod,
  removalTouchesPeriod,
} from './healthPeriodDeletionScope';

const topics = [
  'measurements',
  'activity',
  'sleep',
  'medications',
  'symptoms',
] as const;
const tables: Record<string, string> = {
  health_observation: 'health_observations',
  medication_definition: 'medication_definitions',
  dose_event: 'dose_events',
};
// Synthetic rows around the cited window [2026-10-01, 2026-10-05).
const rows: readonly [
  RecordKind,
  { readonly id: string; [key: string]: unknown },
][] = [
  [
    'health_observation',
    healthObservation('hr-before', 'heart_rate', '2026-09-30T23:59:59Z'),
  ],
  [
    'health_observation',
    healthObservation('hr-start', 'heart_rate', '2026-10-01T00:00:00Z'),
  ],
  [
    'health_observation',
    healthObservation('hr-inside', 'heart_rate', '2026-10-02T12:00:00Z'),
  ],
  [
    'health_observation',
    healthObservation('hr-end', 'heart_rate', '2026-10-05T00:00:00Z'),
  ],
  [
    'health_observation',
    healthObservation('hr-after', 'heart_rate', '2026-10-06T12:00:00Z'),
  ],
  [
    'health_observation',
    healthObservation('steps-inside', 'step_count', '2026-10-02T12:00:00Z'),
  ],
  [
    'health_observation',
    healthObservation(
      'workout-across',
      'workout_duration',
      '2026-09-30T23:00:00Z',
      'healthkit',
      'imported',
      '2026-10-01T01:00:00Z',
    ),
  ],
  [
    'health_observation',
    healthObservation(
      'workout-before',
      'workout_duration',
      '2026-09-30T20:00:00Z',
      'healthkit',
      'imported',
      '2026-09-30T21:00:00Z',
    ),
  ],
  [
    'health_observation',
    {
      ...healthObservation(
        'sleep-across',
        'sleep',
        '2026-10-04T22:00:00Z',
        'healthkit',
        'imported',
        '2026-10-05T06:00:00Z',
      ),
      value: { kind: 'text', text: '3' },
    },
  ],
  [
    'medication_definition',
    medicationDefinition('definition', '2026-09-01T00:00:00Z'),
  ],
  [
    'dose_event',
    importedDoseEvent('dose-inside', '2026-10-02T12:00:00Z', 'taken'),
  ],
  [
    'dose_event',
    importedDoseEvent('dose-after', '2026-10-05T00:00:00Z', 'taken'),
  ],
];

/** The facts captured in a real HealthKit commit, judged in memory, must
 * agree row by row and topic by topic with the SQL rule that withdraws saved
 * period questions on deletion. */
test('a deleted row touches a cited period exactly when the storage rule counts it', async () => {
  const f = await visitHealthFixture();
  try {
    for (const [kind, row] of rows)
      await f.records.put(kind, {
        ...row,
        ingestedAt: '2026-12-01T00:00:00Z',
      } as never);
    const stored = new Map<string, boolean>();
    for (const topic of topics) {
      const guard = healthPeriodDeletionGuards(topic);
      for (const [kind, row] of rows) {
        const table = tables[kind]!;
        const sql = `SELECT EXISTS (SELECT 1 FROM ${table} h, (SELECT ? AS topic, ? AS from_key, ? AS to_key) p WHERE h.id = ? AND (${guard[table]!.replaceAll('OLD.', 'h.')})) AS hit`;
        const result = await f.database.execute(sql, [
          topic,
          localQueryTimestampKey(periodWindow.fromInclusive),
          localQueryTimestampKey(periodWindow.toExclusive),
          row.id,
        ]);
        stored.set(`${topic}/${row.id}`, Number(result.rows[0]!.hit) === 1);
      }
    }
    const deleted = await commitHealthKitChanges(f.records, async writer => {
      for (const [kind, row] of rows) await writer.delete(kind, row.id);
      return rows.length;
    });
    expect(deleted).toBe(rows.length);
    const mismatches: string[] = [];
    for (const topic of topics)
      for (const [, row] of rows) {
        const removed = removedRecord(row.id);
        // Only period facts are kept, never values or provenance.
        expect(Object.keys(removed ?? {})).not.toContain('provenance');
        const memory =
          !!removed && removalTouchesPeriod(removed, topic, periodWindow);
        if (stored.get(`${topic}/${row.id}`) !== memory)
          mismatches.push(`${topic}/${row.id}: memory ${memory}`);
      }
    expect(mismatches).toEqual([]);
    // The matrix exercises both outcomes.
    expect([...stored.values()].filter(Boolean).length).toBeGreaterThan(4);
  } finally {
    f.close();
  }
});

test('an unreadable time or window counts as touching the period', () => {
  expect(
    deletedRowTouchesPeriod(
      { kind: 'health_observation', effectiveAt: 'not a time' },
      'measurements',
      periodWindow,
    ),
  ).toBe(true);
  expect(
    deletedRowTouchesPeriod({ kind: 'dose_event' }, 'medications', {
      fromInclusive: undefined,
      toExclusive: periodWindow.toExclusive,
    }),
  ).toBe(true);
});
