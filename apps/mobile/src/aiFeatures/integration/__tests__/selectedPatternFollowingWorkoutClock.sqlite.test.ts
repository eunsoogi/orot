import { createRecordRepository } from '@orot/storage';
import { healthPatternPlanFor } from '../../../healthEvidence/healthContext/healthPatternCatalog';
import { compareHealthPattern } from '../../../healthEvidence/healthContext/healthPatternComparison';
import { eligibleHealthPatternPlans } from '../../../healthEvidence/healthContext/healthPatternEligibility';
import { createHealthContextReader } from '../../../healthEvidence/healthContext/reader';
import { readCommittedHealthPatternRecommendations } from '../../../healthEvidence/healthContext/healthPatternSummary';
import { initializeMemoryOnlyTempStore } from '../../../storage/memoryOnlyTempStore';
import { openFinalSaveSqlite } from '../../../storage/testSupport/finalSaveSqlite';
import {
  createSelectedPatternQuantityReader,
  supportsSelectedHealthPatternPlan,
} from '../selectedPatternQuantityReader';
import {
  prepareReportDatabase,
  reportObservation,
} from '../testSupport/dailyReportFailureStageFixtures';

const at = (day: number, time: string) =>
  `2035-01-${String(day).padStart(2, '0')}T${time}:00Z`;
const hour = (n: number) => String(n).padStart(2, '0') + ':00';

test('verified sleep episodes pair with following day first and last workout clocks only', async () => {
  const fixture = openFinalSaveSqlite(true);
  try {
    await prepareReportDatabase(fixture.database);
    await initializeMemoryOnlyTempStore(fixture.database);
    const repository = createRecordRepository(fixture.database);
    const provenance = (id: string) => ({
      ...reportObservation.provenance,
      origin: 'imported' as const,
      sourceRecordIds: [id],
      source: {
        system: 'healthkit',
        sourceIdentifier: 'synthetic.watch',
        productType: 'watch',
      },
    });
    const workout = async (
      id: string,
      day: number,
      startHour: number,
      endHour: number,
    ) => {
      const start = at(day, hour(startHour));
      const end = at(day, hour(endHour));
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
        provenance: provenance(id),
      });
    };
    await workout('prior-workout-not-following', 2, 8, 9);
    for (let day = 2; day <= 7; day++) {
      const start = at(day, '21:0' + day);
      const end = at(day + 1, hour(day));
      const id = 'sleep-' + day;
      await repository.put('health_observation', {
        ...reportObservation,
        id,
        concept: 'HKCategoryTypeIdentifierSleepAnalysis',
        observationKind: 'other',
        effectiveAt: start,
        recordedAt: start,
        endedAt: end,
        ingestedAt: end,
        value: { kind: 'text', text: '3' },
        provenance: provenance(id),
      });
      await workout('next-workout-' + day, day + 1, 9 + day, 10 + day);
    }
    await workout('last-session-endpoint', 8, 21, 22);
    const scope = {
      window: {
        fromInclusive: at(1, '00:00'),
        toExclusive: at(10, '00:00'),
        timeZone: 'UTC',
      },
    };
    let active = true;
    const signal = new AbortController().signal;
    const input = { signal, isCurrent: () => active };
    const read = createSelectedPatternQuantityReader(fixture.database, {
      isCurrent: () => active,
      protectedDataAvailable: async () => active,
    });
    const summary = await readCommittedHealthPatternRecommendations(
      createHealthContextReader(fixture.database),
      {
        window: scope.window,
        signal,
        current: () => active,
        protectedDataAvailable: async () => active,
        canSelectAdditionalPlan: supportsSelectedHealthPatternPlan,
      },
    );
    if (summary.status !== 'ready')
      throw Error('Missing canonical available plans');
    for (const [sleep, group] of [
      ['asleep-duration', 'lower_vs_upper_observed'],
      ['bedtime-clock', 'earlier_vs_later_observed'],
      ['wake-clock', 'earlier_vs_later_observed'],
    ] as const) {
      for (const [clock, difference] of [
        ['workout-start-clock', 180],
        ['workout-end-clock', 280],
      ] as const) {
        const plan = healthPatternPlanFor(
          sleep,
          clock,
          'following_civil_day',
          group,
        )!;
        expect(eligibleHealthPatternPlans(summary)).toContain(plan);
        expect(summary.availability).toContainEqual(
          expect.objectContaining({
            planId: plan.id,
            lowerCount: 3,
            upperCount: 3,
            selectedReferenceCount: 13,
          }),
        );
        const result = await read(plan, scope, input);
        if (result.status !== 'ready')
          throw Error(`${sleep}/${clock}: ${result.status}`);
        expect(
          compareHealthPattern(plan, result.exposure, result.outcome),
        ).toMatchObject({
          status: 'difference',
          outcomeDifference: difference,
        });
        const first = result.outcome.observations[0]!;
        expect(first.from).toBe(at(3, '11:00'));
        expect(result.registry.resolve(first.references[0]!)?.evidenceId).toBe(
          'next-workout-2',
        );
        expect(await result.reproveScope(signal)).toBe(true);
      }
    }
    active = false;
    const plan = healthPatternPlanFor(
      'asleep-duration',
      'workout-start-clock',
      'following_civil_day',
      'lower_vs_upper_observed',
    )!;
    await expect(read(plan, scope, input)).resolves.toEqual({
      status: 'denied',
    });
  } finally {
    fixture.close();
  }
});
