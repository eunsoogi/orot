import { createRecordRepository } from '@orot/storage';
import { healthPatternPlanFor } from '../../../healthEvidence/healthContext/healthPatternCatalog';
import { compareHealthPattern } from '../../../healthEvidence/healthContext/healthPatternComparison';
import { initializeMemoryOnlyTempStore } from '../../../storage/memoryOnlyTempStore';
import { openFinalSaveSqlite } from '../../../storage/testSupport/finalSaveSqlite';
import {
  createSelectedPatternQuantityReader,
  supportsSelectedHealthPatternPlan,
} from '../selectedPatternQuantityReader';
import { createHealthContextReader } from '../../../healthEvidence/healthContext/reader';
import { readCommittedHealthPatternRecommendations } from '../../../healthEvidence/healthContext/healthPatternSummary';
import { eligibleHealthPatternPlans } from '../../../healthEvidence/healthContext/healthPatternEligibility';
import {
  prepareReportDatabase,
  reportObservation,
} from '../testSupport/dailyReportFailureStageFixtures';

test('uses observed local weekdays and weekends, with one citation per day and no missing zero', async () => {
  const fixture = openFinalSaveSqlite(true);
  try {
    await prepareReportDatabase(fixture.database);
    await initializeMemoryOnlyTempStore(fixture.database);
    const repository = createRecordRepository(fixture.database);
    const observations = [
      ['2025-03-08T01:00:00Z', '2025-03-08T02:00:00Z', 1000], // Friday in New York.
      ['2025-03-08T17:00:00Z', '2025-03-08T18:00:00Z', 0],
      ['2025-03-09T17:00:00Z', '2025-03-09T18:00:00Z', 3000],
      ['2025-03-10T17:00:00Z', '2025-03-10T18:00:00Z', 1100],
      ['2025-03-14T17:00:00Z', '2025-03-14T18:00:00Z', 1200],
      ['2025-03-15T17:00:00Z', '2025-03-15T18:00:00Z', 4000],
      ['2025-03-16T17:00:00Z', '2025-03-16T18:00:00Z', 5000],
      ['2025-03-17T17:00:00Z', '2025-03-17T18:00:00Z', 1300],
    ] as const;
    for (const [index, [start, end, amount]] of observations.entries()) {
      const id = 'synthetic-step-' + index;
      await repository.put('health_observation', {
        ...reportObservation,
        id,
        concept: 'step_count',
        observationKind: 'measurement',
        effectiveAt: start,
        recordedAt: start,
        endedAt: end,
        ingestedAt: end,
        value: { kind: 'quantity', unit: 'count', amount },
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
    const plan = healthPatternPlanFor(
      'steps',
      'steps',
      'same_civil_day',
      'weekday_vs_weekend_observed',
    )!;
    let active = true;
    const signal = new AbortController().signal;
    const input = { signal, isCurrent: () => active };
    const read = createSelectedPatternQuantityReader(fixture.database, {
      isCurrent: () => active,
      protectedDataAvailable: async () => active,
    });
    expect(supportsSelectedHealthPatternPlan(plan)).toBe(true);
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
      throw Error('No summary: ' + summary.status);
    expect(eligibleHealthPatternPlans(summary)).toContain(plan);
    expect(summary.availability).toContainEqual(
      expect.objectContaining({
        planId: plan.id,
        lowerCount: 4,
        upperCount: 4,
        selectedReferenceCount: 8,
      }),
    );
    const result = await read(plan, scope, input);
    if (result.status !== 'ready')
      throw Error('Steps comparison unavailable: ' + result.status);
    expect(result.exposure).toBe(result.outcome);
    const comparison = compareHealthPattern(
      plan,
      result.exposure,
      result.outcome,
    );
    expect(comparison).toMatchObject({
      status: 'difference',
      exposureSplit: null,
      outcomeDifference: 1850,
      lower: { mean: 1150 },
      upper: { mean: 3000 },
    });
    if (comparison.status !== 'difference')
      throw Error('Missing calculated cohorts');
    expect(comparison.lower.pairs).toHaveLength(4);
    expect(comparison.upper.pairs).toHaveLength(4);
    expect(comparison.lower.pairs[0]?.outcomeDate).toBe('2025-03-07');
    expect(comparison.upper.pairs[0]?.outcome).toBe(0);
    await repository.delete('health_observation', 'synthetic-step-1');
    expect(await result.reproveScope(signal)).toBe(false);
    const remaining = await read(plan, scope, input);
    if (remaining.status !== 'ready') throw Error(remaining.status);
    const reduced = compareHealthPattern(
      plan,
      remaining.exposure,
      remaining.outcome,
    );
    if (reduced.status !== 'difference') throw Error(reduced.status);
    expect(reduced.lower.mean).toBe(1150);
    expect(reduced.upper.mean).toBe(4000);
    expect(reduced.outcomeDifference).toBe(2850);
    expect(reduced.lower.pairs).toHaveLength(4);
    expect(reduced.upper.pairs).toHaveLength(3);
    for (const index of [2, 5, 6])
      await repository.delete('health_observation', 'synthetic-step-' + index);
    await expect(read(plan, scope, input)).resolves.toEqual({
      status: 'non-comparable',
    });
    active = false;
    await expect(read(plan, scope, input)).resolves.toEqual({
      status: 'denied',
    });
  } finally {
    fixture.close();
  }
});
