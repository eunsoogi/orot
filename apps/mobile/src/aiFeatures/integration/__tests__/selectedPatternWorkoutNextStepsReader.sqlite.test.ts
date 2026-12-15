import { createRecordRepository } from '@orot/storage';
import { healthPatternPlanFor } from '../../../healthEvidence/healthContext/healthPatternCatalog';
import { matchHealthPatternPairs } from '../../../healthEvidence/healthContext/healthPatternPairing';
import { compareHealthPattern } from '../../../healthEvidence/healthContext/healthPatternComparison';
import { initializeMemoryOnlyTempStore } from '../../../storage/memoryOnlyTempStore';
import { openFinalSaveSqlite } from '../../../storage/testSupport/finalSaveSqlite';
import {
  createSelectedPatternQuantityReader,
  supportsSelectedHealthPatternPlan,
} from '../selectedPatternQuantityReader';
import { createHealthContextReader } from '../../../healthEvidence/healthContext/reader';
import { readCommittedHealthPatternRecommendations } from '../../../healthEvidence/healthContext/healthPatternSummary';
import {
  prepareReportDatabase,
  reportObservation,
} from '../testSupport/dailyReportFailureStageFixtures';

const at = (day: number, time: string) =>
  `2035-01-${String(day).padStart(2, '0')}T${time}:00Z`;

test('matches workouts only to the following observed civil day and keeps measured zero', async () => {
  const fixture = openFinalSaveSqlite(true);
  try {
    await prepareReportDatabase(fixture.database);
    await initializeMemoryOnlyTempStore(fixture.database);
    const repository = createRecordRepository(fixture.database);
    for (let day = 1; day <= 8; day++) {
      if (day !== 7) {
        const sessions = day < 4 ? 1 : 2;
        for (let ordinal = 0; ordinal < sessions; ordinal++) {
          const start = at(
            day,
            ordinal === 0 ? (day < 4 ? '08:00' : '10:00') : '13:00',
          );
          const end = at(
            day,
            ordinal === 0 ? (day < 4 ? '09:00' : '11:00') : '14:00',
          );
          const id = `exercise-${day}-${ordinal}`;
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
      if (day === 8) continue;
      const start = at(day, '11:00');
      const end = at(day, '12:00');
      const id = 'steps-' + day;
      await repository.put('health_observation', {
        ...reportObservation,
        id,
        concept: 'step_count',
        observationKind: 'measurement',
        effectiveAt: start,
        recordedAt: start,
        endedAt: end,
        ingestedAt: end,
        value: {
          kind: 'quantity',
          unit: 'count',
          amount: day === 2 ? 0 : day * 500,
        },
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
    const scope = {
      window: {
        fromInclusive: '2034-12-31T15:00:00Z',
        toExclusive: at(9, '15:00'),
        timeZone: 'Asia/Seoul',
      },
    };
    let current = true;
    const owner = {
      isCurrent: () => current,
      protectedDataAvailable: async () => current,
    };
    const reader = createSelectedPatternQuantityReader(fixture.database, owner);
    const signal = new AbortController().signal;
    const input = { signal, isCurrent: () => current };
    for (const [metric, low, high] of [
      ['workout-active-minutes', 30, 60],
      ['workout-elapsed-minutes', 60, 120],
      ['workout-sessions', 1, 2],
    ] as const) {
      const plan = healthPatternPlanFor(
        metric,
        'steps',
        'following_civil_day',
        'lower_vs_upper_observed',
      )!;
      const result = await reader(plan, scope, input);
      if (result.status !== 'ready') throw Error(metric + ': ' + result.status);
      expect(result.exposure.observations.map(point => point.value)).toEqual([
        low,
        low,
        low,
        high,
        high,
        high,
      ]);
      expect(result.outcome.observations.map(point => point.value)).toEqual([
        0, 1500, 2000, 2500, 3000, 3500,
      ]);
      const selected = result.outcome.observations[0]!.references;
      expect(selected).toHaveLength(1);
      await expect(
        result.registry.readSource(selected[0]!, signal),
      ).resolves.toMatchObject({
        status: 'available',
        document: {
          records: [
            expect.objectContaining({
              record: expect.objectContaining({ id: 'steps-2' }),
            }),
          ],
        },
      });
      expect(
        compareHealthPattern(plan, result.exposure, result.outcome),
      ).toMatchObject({
        status: 'difference',
      });
      current = false;
      expect(await result.reproveScope(signal)).toBe(false);
      await expect(reader(plan, scope, input)).resolves.toEqual({
        status: 'denied',
      });
      current = true;
    }
    const summary = await readCommittedHealthPatternRecommendations(
      createHealthContextReader(fixture.database),
      {
        window: scope.window,
        signal,
        current: input.isCurrent,
        protectedDataAvailable: owner.protectedDataAvailable,
        canSelectAdditionalPlan: supportsSelectedHealthPatternPlan,
      },
    );
    for (const [metric, expected] of [
      ['workout-start-clock', [1020, 1020, 1020, 1140, 1140, 1140]],
      ['workout-end-clock', [1080, 1080, 1080, 1380, 1380, 1380]],
    ] as const) {
      const plan = healthPatternPlanFor(
        metric,
        'steps',
        'following_civil_day',
        'earlier_vs_later_observed',
      )!;
      expect(supportsSelectedHealthPatternPlan(plan)).toBe(true);
      expect(summary).toMatchObject({
        status: 'ready',
        availability: expect.arrayContaining([
          expect.objectContaining({
            planId: plan.id,
            selectedReferenceCount: 15,
          }),
        ]),
      });
      const result = await reader(plan, scope, input);
      if (result.status !== 'ready') throw Error(metric + ': ' + result.status);
      const pairs = matchHealthPatternPairs(
        plan,
        result.exposure,
        result.outcome,
      );
      if (pairs.status !== 'paired') throw Error('missing civil pairs');
      expect(pairs.pairs.map(p => p.exposure)).toEqual(expected);
      expect(pairs.pairs.map(p => p.outcome)).toEqual([
        0, 1500, 2000, 2500, 3000, 3500,
      ]);
      expect(pairs.pairs.at(-1)?.exposureReferences).toHaveLength(2);
    }
  } finally {
    fixture.close();
  }
});
