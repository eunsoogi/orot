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

test('weekday and weekend workout clocks use exact first and last complete local sessions', async () => {
  const fixture = openFinalSaveSqlite(true);
  try {
    await prepareReportDatabase(fixture.database);
    await initializeMemoryOnlyTempStore(fixture.database);
    const repository = createRecordRepository(fixture.database);
    const observed = [
      ['2025-03-08T01:00:00Z', '2025-03-08T02:00:00Z'], // Local Friday 20:00.
      ['2025-03-08T18:00:00Z', '2025-03-08T19:00:00Z'],
      ['2025-03-09T17:00:00Z', '2025-03-09T18:00:00Z'], // Still 13:00 after DST.
      ['2025-03-10T12:00:00Z', '2025-03-10T13:00:00Z'],
      ['2025-03-14T12:00:00Z', '2025-03-14T13:00:00Z'],
      ['2025-03-15T17:00:00Z', '2025-03-15T18:00:00Z'],
      ['2025-03-16T17:00:00Z', '2025-03-16T18:00:00Z'],
      ['2025-03-16T20:00:00Z', '2025-03-16T21:00:00Z'], // Later Sunday session.
      ['2025-03-17T12:00:00Z', '2025-03-17T13:00:00Z'],
    ] as const;
    for (const [index, [start, end]] of observed.entries()) {
      const id = 'workout-clock-' + index;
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
    const scope = {
      window: {
        fromInclusive: '2025-03-07T05:00:00Z',
        toExclusive: '2025-03-18T04:00:00Z',
        timeZone: 'America/New_York',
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
      throw Error('Missing authorized availability');
    for (const [metric, weekdayMean, weekendMean] of [
      ['workout-start-clock', 660, 780],
      ['workout-end-clock', 720, 885],
    ] as const) {
      const plan = healthPatternPlanFor(
        metric,
        metric,
        'same_civil_day',
        'weekday_vs_weekend_observed',
      )!;
      expect(eligibleHealthPatternPlans(summary)).toContain(plan);
      expect(summary.availability).toContainEqual(
        expect.objectContaining({
          planId: plan.id,
          lowerCount: 4,
          upperCount: 4,
          selectedReferenceCount: 9,
        }),
      );
      const result = await read(plan, scope, input);
      if (result.status !== 'ready') throw Error(metric + ': ' + result.status);
      expect(result.exposure).toBe(result.outcome);
      const comparison = compareHealthPattern(
        plan,
        result.exposure,
        result.outcome,
      );
      expect(comparison).toMatchObject({
        status: 'difference',
        exposureSplit: null,
        outcomeDifference: weekendMean - weekdayMean,
        lower: { mean: weekdayMean },
        upper: { mean: weekendMean },
      });
      if (comparison.status !== 'difference')
        throw Error('No valid clock comparison');
      expect(comparison.lower.pairs).toHaveLength(4);
      expect(comparison.upper.pairs).toHaveLength(4);
      expect(comparison.lower.pairs[0]?.outcomeDate).toBe('2025-03-07');
      expect(comparison.upper.pairs.at(-1)?.outcomeReferences).toHaveLength(2);
      active = false;
      expect(await result.reproveScope(signal)).toBe(false);
      await expect(read(plan, scope, input)).resolves.toEqual({
        status: 'denied',
      });
      active = true;
    }
    const plan = healthPatternPlanFor(
      'workout-start-clock',
      'workout-start-clock',
      'same_civil_day',
      'weekday_vs_weekend_observed',
    )!;
    const beforeDeletion = await read(plan, scope, input);
    if (beforeDeletion.status !== 'ready') throw Error(beforeDeletion.status);
    await repository.delete('health_observation', 'workout-clock-1');
    expect(await beforeDeletion.reproveScope(signal)).toBe(false);
    const remaining = await read(plan, scope, input);
    if (remaining.status !== 'ready') throw Error(remaining.status);
    const reduced = compareHealthPattern(
      plan,
      remaining.exposure,
      remaining.outcome,
    );
    if (reduced.status !== 'difference') throw Error(reduced.status);
    expect(reduced.lower.mean).toBe(660);
    expect(reduced.upper.mean).toBe(780);
    expect(reduced.lower.pairs).toHaveLength(4);
    expect(reduced.upper.pairs).toHaveLength(3);
    for (const index of [2, 5, 6, 7])
      await repository.delete('health_observation', 'workout-clock-' + index);
    await expect(read(plan, scope, input)).resolves.toEqual({
      status: 'non-comparable',
    });
  } finally {
    fixture.close();
  }
});
