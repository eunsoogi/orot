import {
  modelWireWithoutSelectedPeriod,
  syntheticHealthPatternTools,
} from '../testSupport/healthPatternToolsFixture';
import { createRecordRepository } from '@orot/storage';
import { healthPatternPlanFor } from '../../../healthEvidence/healthContext/healthPatternCatalog';
import { compareHealthPattern } from '../../../healthEvidence/healthContext/healthPatternComparison';
import { initializeMemoryOnlyTempStore } from '../../../storage/memoryOnlyTempStore';
import { openFinalSaveSqlite } from '../../../storage/testSupport/finalSaveSqlite';
import {
  supportsSelectedHealthPatternPlan,
  createSelectedPatternQuantityReader,
} from '../selectedPatternQuantityReader';
import { requireSelectedAi } from '../provider';
import { createSelectedHealthPatternService } from '../selectedHealthPatternService';
import { createHealthContextReader } from '../../../healthEvidence/healthContext/reader';
import { eligibleHealthPatternPlans } from '../../../healthEvidence/healthContext/healthPatternEligibility';
import {
  confirmHealthPatternRecommendationGeneration,
  readCommittedHealthPatternRecommendations,
} from '../../../healthEvidence/healthContext/healthPatternSummary';
import {
  prepareReportDatabase,
  reportObservation,
  reportProvider,
  selectedReportProvider,
} from '../testSupport/dailyReportFailureStageFixtures';

const at = (day: number, time: string) =>
  `2035-01-${String(day).padStart(2, '0')}T${time}:00Z`;

it('uses local bedtime dates, shares one protected source series, and keeps exact sleep citations', async () => {
  const f = openFinalSaveSqlite(true);
  try {
    await prepareReportDatabase(f.database);
    await initializeMemoryOnlyTempStore(f.database);
    const repository = createRecordRepository(f.database);
    const dates = [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16];
    for (const day of dates) {
      const morning = new Date(at(day, '12:00')).getUTCDay();
      // New York bedtime is the previous local date. Early Sunday/Monday
      // UTC here means Saturday/Sunday local, not a UTC wake-day split.
      const weekend = morning === 0 || morning === 1;
      const onset = at(day, weekend ? '04:00' : '02:00');
      const wake = at(day, weekend ? '14:00' : '10:00');
      await repository.put('health_observation', {
        ...reportObservation,
        id: 'sleep-' + day,
        concept: 'HKCategoryTypeIdentifierSleepAnalysis',
        observationKind: 'other',
        effectiveAt: onset,
        recordedAt: onset,
        endedAt: wake,
        ingestedAt: wake,
        value: { kind: 'text', text: '3' },
        provenance: {
          ...reportObservation.provenance,
          origin: 'imported',
          source: {
            system: 'healthkit',
            sourceIdentifier: 'synthetic.watch',
            productType: 'watch',
          },
          sourceRecordIds: ['sleep-source-' + day],
        },
      });
    }
    const scope = {
      window: {
        fromInclusive: at(1, '05:00'),
        toExclusive: at(18, '05:00'),
        timeZone: 'America/New_York',
      },
    };
    const metrics = ['asleep-duration', 'bedtime-clock', 'wake-clock'] as const;
    const plans = metrics.map(metric =>
      healthPatternPlanFor(
        metric,
        metric,
        'same_civil_day',
        'weekday_vs_weekend_observed',
      )!,
    );
    let active = true;
    const signal = new AbortController().signal;
    const info = { signal, isCurrent: () => active };
    const owner = {
      isCurrent: info.isCurrent,
      protectedDataAvailable: async () => active,
    };
    const proof = await readCommittedHealthPatternRecommendations(
      createHealthContextReader(f.database),
      {
        window: scope.window,
        signal,
        current: owner.isCurrent,
        protectedDataAvailable: owner.protectedDataAvailable,
        canSelectAdditionalPlan: supportsSelectedHealthPatternPlan,
      },
    );
    expect(eligibleHealthPatternPlans(proof)).toEqual(
      expect.arrayContaining(plans),
    );
    expect(proof).toMatchObject({
      availability: expect.arrayContaining(
        plans.map(plan =>
          expect.objectContaining({
            planId: plan.id,
            lowerCount: 10,
            upperCount: 4,
            selectedReferenceCount: 14,
          }),
        ),
      ),
    });
    const reader = createSelectedPatternQuantityReader(f.database, owner);
    for (const [index, plan] of plans.entries()) {
      const result = await reader(plan, scope, info);
      if (result.status !== 'ready')
        throw Error('No selected sleep: ' + result.status);
      expect(result.exposure).toBe(result.outcome);
      const resultComparison = compareHealthPattern(
        plan,
        result.exposure,
        result.outcome,
      );
      expect(resultComparison).toMatchObject({
        status: 'difference',
        outcomeDifference: [7200, 120, 240][index],
      });
    }
    const provider = reportProvider(
      JSON.stringify({
        type: 'result',
        value: { presentation: 'difference-first' },
        citations: ['e1'],
      }),
    );
    const generate = jest.spyOn(provider, 'generate');
    const analysis = createSelectedHealthPatternService({
      selectedAi: async () =>
        requireSelectedAi(selectedReportProvider(provider)),
      consent: { authorize: jest.fn(async () => 'authorized' as const) },
      tools: syntheticHealthPatternTools(),
    });
    const question = {
      plan: plans[0]!,
      question: 'Synthetic weekday and weekend sleep',
    };
    expect(
      analysis.prepare({
        question,
        window: scope.window,
        isCurrent: owner.isCurrent,
        readSelectedSeries: reader,
      }),
    ).toBe(true);
    const answer = await analysis.launch(question, info);
    if (answer.status !== 'ready')
      throw Error('Missing shared answer: ' + answer.status);
    expect(answer.references).toHaveLength(dates.length);
    expect(generate).toHaveBeenCalledTimes(1);
    expect(
      modelWireWithoutSelectedPeriod(generate.mock.calls, scope.window),
    ).not.toMatch(/sleep-3|synthetic.watch|2035-01-/);
    await repository.delete('health_observation', 'sleep-3');
    expect(await confirmHealthPatternRecommendationGeneration(proof)).toBe(
      false,
    );
    active = false;
    await expect(reader(plans[0]!, scope, info)).resolves.toEqual({
      status: 'denied',
    });
  } finally {
    f.close();
  }
});
