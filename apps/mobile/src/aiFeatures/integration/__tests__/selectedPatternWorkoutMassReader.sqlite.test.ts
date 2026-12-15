import { createRecordRepository } from '@orot/storage';
import { createHealthContextReader } from '../../../healthEvidence/healthContext/reader';
import { readCommittedHealthPatternRecommendations } from '../../../healthEvidence/healthContext/healthPatternSummary';
import { healthPatternPlanFor } from '../../../healthEvidence/healthContext/healthPatternCatalog';
import { compareHealthPattern } from '../../../healthEvidence/healthContext/healthPatternComparison';
import { initializeMemoryOnlyTempStore } from '../../../storage/memoryOnlyTempStore';
import { openFinalSaveSqlite } from '../../../storage/testSupport/finalSaveSqlite';
import {
  supportsSelectedHealthPatternPlan,
  createSelectedPatternQuantityReader,
} from '../selectedPatternQuantityReader';
import {
  prepareReportDatabase,
  reportObservation,
} from '../testSupport/dailyReportFailureStageFixtures';

const at = (day: number, time: string) =>
  `2035-01-${String(day).padStart(2, '0')}T${time}:00Z`;

test('workout minutes and session counts use precisely paired measured mass and current originals', async () => {
  const fixture = openFinalSaveSqlite(true);
  try {
    await prepareReportDatabase(fixture.database);
    await initializeMemoryOnlyTempStore(fixture.database);
    const repository = createRecordRepository(fixture.database);
    for (let day = 1; day <= 10; day++) {
      if (day !== 10) {
        const measured = at(day, '12:00');
        await repository.put('health_observation', {
          ...reportObservation,
          id: 'mass-' + day,
          concept: 'body_mass',
          effectiveAt: measured,
          recordedAt: measured,
          ingestedAt: measured,
          value: { kind: 'quantity', unit: 'kg', amount: 60 + day },
          provenance: {
            ...reportObservation.provenance,
            origin: 'imported',
            sourceRecordIds: ['mass-' + day],
            source: {
              system: 'healthkit',
              sourceIdentifier: 'synthetic.scale',
              productType: 'scale',
            },
          },
        });
      }
      if (day === 9) continue; // A measured weight is not a zero-workout day.
      const sessions = day < 5 ? 1 : 2;
      for (let ordinal = 0; ordinal < sessions; ordinal++) {
        const start = at(day, ordinal === 0 ? '08:00' : '16:00');
        const end = at(day, ordinal === 0 ? '09:00' : '17:00');
        const id = 'workout-' + day + '-' + ordinal;
        await repository.put('health_observation', {
          ...reportObservation,
          id,
          concept: 'workout_duration',
          effectiveAt: start,
          recordedAt: start,
          endedAt: end,
          ingestedAt: end,
          value: { kind: 'quantity', unit: 'min', amount: 30 },
          workout: { activityName: 'running', activityType: 37 },
          provenance: {
            ...reportObservation.provenance,
            origin: 'imported',
            sourceRecordIds: [id],
            source: {
              system: 'healthkit',
              sourceIdentifier: 'synthetic.watch',
              productType: 'watch',
            },
          },
        });
      }
    }
    const scope = {
      window: {
        fromInclusive: at(1, '00:00'),
        toExclusive: at(11, '00:00'),
        timeZone: 'UTC',
      },
    };
    let active = true;
    const reader = createSelectedPatternQuantityReader(fixture.database, {
      isCurrent: () => active,
      protectedDataAvailable: async () => active,
    });
    const signal = new AbortController().signal;
    const selection = { signal, isCurrent: () => active };
    const summary = await readCommittedHealthPatternRecommendations(
      createHealthContextReader(fixture.database),
      {
        window: scope.window,
        signal,
        current: () => true,
        protectedDataAvailable: async () => true,
        canSelectAdditionalPlan: supportsSelectedHealthPatternPlan,
      },
    );
    if (summary.status !== 'ready')
      throw Error('Missing canonical availability');
    for (const [metric, values] of [
      ['workout-active-minutes', [30, 60]],
      ['workout-elapsed-minutes', [60, 120]],
      ['workout-sessions', [1, 2]],
    ] as const) {
      const plan = healthPatternPlanFor(
        metric,
        'body-mass',
        'same_civil_day',
        'lower_vs_upper_observed',
      )!;
      expect(supportsSelectedHealthPatternPlan(plan)).toBe(true);
      expect(summary.availability).toContainEqual(
        expect.objectContaining({
          planId: plan.id,
          selectedReferenceCount: 20,
        }),
      );
      const result = await reader(plan, scope, selection);
      if (result.status !== 'ready') throw Error(metric + ': ' + result.status);
      expect(result.exposure.observations.map(point => point.value)).toEqual([
        values[0],
        values[0],
        values[0],
        values[0],
        values[1],
        values[1],
        values[1],
        values[1],
      ]);
      expect(result.outcome.observations.map(point => point.value)).toEqual([
        61, 62, 63, 64, 65, 66, 67, 68,
      ]);
      expect(result.exposure.observations[4]?.references).toHaveLength(2);
      expect(
        compareHealthPattern(plan, result.exposure, result.outcome),
      ).toMatchObject({
        status: 'difference',
      });
      expect(await result.reproveScope(signal)).toBe(true);
      active = false;
      expect(await result.reproveScope(signal)).toBe(false);
      await expect(reader(plan, scope, selection)).resolves.toEqual({
        status: 'denied',
      });
      active = true;
    }
  } finally {
    fixture.close();
  }
});
