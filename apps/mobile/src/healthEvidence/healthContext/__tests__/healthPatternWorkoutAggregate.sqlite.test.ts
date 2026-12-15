import {
  createRecordRepository,
  localQueryTimestampKey,
  runMigrations,
} from '@orot/storage';
import { healthObservation } from '../../../../../../packages/storage/__tests__/localQueryTestSupport';
import { createHealthEvidenceTestDatabase } from '../../testSupport/localEvidenceTestSupport';
import { readHealthPatternWorkoutDays } from '../healthPatternWorkoutAggregate';
import { readSelectedPatternWorkoutOperand } from '../selectedPatternWorkoutOperand';
import { healthContextDays } from '../window';

const realWorkout = 'a5abd998-9bf8-474a-9580-47b9e1121837';
const at = (day: string, hour: string) => `2026-10-${day}T${hour}:00Z`;
function row(
  id: string,
  sourceId: string,
  from: string,
  through: string,
  active: number,
) {
  const fixture = healthObservation(
    id,
    'workout_duration',
    from,
    'healthkit',
    'imported',
    through,
  );
  return {
    ...fixture,
    ingestedAt: through,
    provenance: {
      ...fixture.provenance,
      sourceRecordIds: [sourceId],
      source: { ...fixture.provenance.source!, productType: 'Synthetic Watch' },
    },
    workout: { activityName: 'running', activityType: 37 },
    value: { amount: active, unit: 'min', kind: 'quantity' as const },
  };
}
test('daily workout summaries preserve active and elapsed time, proven aliases and independent conflicting sessions', async () => {
  const { database, close } = createHealthEvidenceTestDatabase();
  try {
    await runMigrations(database);
    const records = createRecordRepository(database);
    const window = {
      fromInclusive: at('01', '00:00'),
      toExclusive: at('05', '00:00'),
      timeZone: 'UTC',
    };
    const days = healthContextDays(window);
    const base = row(
      'healthkit:workouts:' + realWorkout,
      realWorkout,
      at('02', '12:00'),
      at('02', '12:30'),
      20,
    );
    await records.put('health_observation', base);
    await records.put('health_observation', {
      ...base,
      id: 'legacy-duplicate-alias',
    });
    // Independent disjoint session. A day without any session remains absent.
    await records.put(
      'health_observation',
      row('later', 'independent', at('02', '14:00'), at('02', '15:00'), 55),
    );
    // Don't divide or redeclare a session that spans civil midnight.
    await records.put(
      'health_observation',
      row('crossing', 'crossing', at('03', '23:59'), at('04', '00:30'), 30),
    );
    expect([...(await readHealthPatternWorkoutDays(database, days))]).toEqual([
      [
        '2026-10-02',
        {
          activeMinutes: 75,
          elapsedMinutes: 90,
          sessions: 2,
          latestEndKey: localQueryTimestampKey(at('02', '15:00')),
          clockBounds: {
            firstStartAt: at('02', '12:00'),
            latestEndAt: at('02', '15:00'),
          },
        },
      ],
    ]);
    expect(
      await readHealthPatternWorkoutDays(database, days, at('05', '00:00')),
    ).toEqual(new Map());
    await database.transaction(async tx => {
      const operand = await readSelectedPatternWorkoutOperand(
        tx,
        { window },
        'workout-active-minutes',
        new Set(['2026-10-02']),
        new AbortController().signal,
      );
      expect(operand?.records.map(({ record }) => record.id)).toEqual([
        'healthkit:workouts:' + realWorkout,
        'later',
      ]);
      expect(operand?.days[0]?.aggregate.activeMinutes).toBe(75);
    });
    await records.put('health_observation', {
      ...base,
      id: 'distinct-overlaps',
      provenance: { ...base.provenance, sourceRecordIds: ['distinct'] },
    });
    expect(await readHealthPatternWorkoutDays(database, days)).toEqual(
      new Map(),
    );
  } finally {
    close();
  }
});
