import {
  modelWireWithoutSelectedPeriod,
  syntheticHealthPatternTools,
} from '../testSupport/healthPatternToolsFixture';
import { createRecordRepository } from '@orot/storage';
import { shiftDate } from '../../../healthEvidence/healthContext/calendarDate';
import { healthPatternPlanFor } from '../../../healthEvidence/healthContext/healthPatternCatalog';
import { compareHealthPattern } from '../../../healthEvidence/healthContext/healthPatternComparison';
import { eligibleHealthPatternPlans } from '../../../healthEvidence/healthContext/healthPatternEligibility';
import {
  confirmHealthPatternRecommendationGeneration,
  readCommittedHealthPatternRecommendations,
} from '../../../healthEvidence/healthContext/healthPatternSummary';
import { createHealthContextReader } from '../../../healthEvidence/healthContext/reader';
import { installAgentMemorySchema } from '../../../storage/agentMemorySchema';
import { initializeMemoryOnlyTempStore } from '../../../storage/memoryOnlyTempStore';
import { openFinalSaveSqlite } from '../../../storage/testSupport/finalSaveSqlite';
import {
  createSelectedPatternQuantityReader,
  supportsSelectedHealthPatternPlan,
} from '../selectedPatternQuantityReader';
import { requireSelectedAi } from '../provider';
import { createSelectedHealthPatternService } from '../selectedHealthPatternService';
import {
  prepareReportDatabase,
  reportObservation,
  reportProvider,
  selectedReportProvider,
} from '../testSupport/dailyReportFailureStageFixtures';

test('selected next-civil-day pressure uses a previous singleton mass and same-time paired BP across the DST fold', async () => {
  const f = openFinalSaveSqlite(true);
  try {
    await prepareReportDatabase(f.database);
    // The app has its deletion marks before any read.
    await f.database.transaction(installAgentMemorySchema);
    await initializeMemoryOnlyTempStore(f.database);
    const records = createRecordRepository(f.database);
    for (let i = 0; i < 6; i++) {
      const pressureDate = shiftDate('2026-11-01', i * 2);
      // Same UTC date but different civil days in the selected zone,
      // including the night whose clocks change.
      for (const [name, concept, unit, value, time] of [
        ['mass', 'body_mass', 'kg', 70 + i, '02:00:00Z'],
        ['high', 'blood pressure systolic', 'mmHg', 100 + i * 10, '13:00:00Z'],
        ['low', 'blood pressure diastolic', 'mmHg', 60 + i * 5, '13:00:00Z'],
      ] as const) {
        const at = pressureDate + 'T' + time;
        await records.put('health_observation', {
          ...reportObservation,
          id: name + '-' + i,
          concept,
          effectiveAt: at,
          recordedAt: at,
          ingestedAt: at,
          value: { kind: 'quantity', amount: value, unit },
          provenance: {
            ...reportObservation.provenance,
            source: {
              system: 'synthetic',
              sourceIdentifier:
                name === 'mass' ? 'synthetic.scale' : 'synthetic.cuff',
              productType: 'Synthetic device',
            },
          },
        });
      }
    }
    const scope = {
      window: {
        fromInclusive: '2026-10-31T04:00:00Z',
        toExclusive: '2026-11-13T05:00:00Z',
        timeZone: 'America/New_York',
      },
    };
    const plans = (['systolic-pressure', 'diastolic-pressure'] as const).map(
      metric =>
        healthPatternPlanFor(
          'body-mass',
          metric,
          'following_civil_day',
          'lower_vs_upper_observed',
        )!,
    );
    const signal = new AbortController().signal;
    let current = true;
    const owns = () => current;
    const protectedDataAvailable = async () => owns();
    const getSummary = () =>
      readCommittedHealthPatternRecommendations(
        createHealthContextReader(f.database),
        {
          window: scope.window,
          signal,
          current: owns,
          protectedDataAvailable,
          canSelectAdditionalPlan: supportsSelectedHealthPatternPlan,
        },
      );
    const summary = await getSummary();
    expect(await confirmHealthPatternRecommendationGeneration(summary)).toBe(
      true,
    );
    expect(eligibleHealthPatternPlans(summary)).toEqual(
      expect.arrayContaining(plans),
    );
    expect(
      eligibleHealthPatternPlans(summary).some(
        plan =>
          plan.alignment === 'same_civil_day' && plan.exposure !== plan.outcome,
      ),
    ).toBe(false);
    const reader = createSelectedPatternQuantityReader(f.database, {
      isCurrent: owns,
      protectedDataAvailable,
    });
    const request = { signal, isCurrent: owns };
    for (const [index, plan] of plans.entries()) {
      expect(supportsSelectedHealthPatternPlan(plan)).toBe(true);
      const result = await reader(plan, scope, request);
      if (result.status !== 'ready')
        throw Error('Missing protected next-day series: ' + result.status);
      const comparison = compareHealthPattern(
        plan,
        result.exposure,
        result.outcome,
      );
      expect(comparison).toMatchObject({
        status: 'difference',
        outcomeDifference: [30, 15][index],
      });
      expect(
        result.registry.resolve(result.exposure.observations[0]!.references[0]!)
          ?.evidenceId,
      ).toBe('mass-0');
      expect(
        result.registry.resolve(result.outcome.observations[0]!.references[0]!)
          ?.evidenceId,
      ).toBe(index ? 'low-0' : 'high-0');
    }
    const provider = reportProvider(
      JSON.stringify({
        type: 'result',
        value: { presentation: 'difference-first' },
        citations: ['e1'],
      }),
    );
    const generate = jest.spyOn(provider, 'generate');
    const service = createSelectedHealthPatternService({
      selectedAi: async () =>
        requireSelectedAi(selectedReportProvider(provider)),
      consent: { authorize: async () => 'authorized' },
      tools: syntheticHealthPatternTools(),
    });
    const question = { plan: plans[0]!, question: 'Synthetic next civil day' };
    expect(
      service.prepare({
        question,
        window: scope.window,
        isCurrent: owns,
        readSelectedSeries: reader,
      }),
    ).toBe(true);
    const answer = await service.launch(question, request);
    if (answer.status !== 'ready')
      throw Error('Missing common next-day response: ' + answer.status);
    expect(answer.references).toHaveLength(12);
    expect(
      modelWireWithoutSelectedPeriod(generate.mock.calls, scope.window),
    ).not.toMatch(/mass-0|synthetic.cuff|2026-11-/);
    await expect(
      service.openSource(answer, answer.references[0]!, request),
    ).resolves.toMatchObject({ status: 'available' });
    // A real deletion of the *unpublished companion* retires the entire pair.
    await records.delete('health_observation', 'low-0');
    expect(await confirmHealthPatternRecommendationGeneration(summary)).toBe(
      false,
    );
    // Day-group comparisons do not require consecutive dates or mass/pressure pairs.
    expect(
      eligibleHealthPatternPlans(await getSummary())
        .map(plan => plan.id)
        .sort(),
    ).toEqual([
      'same_civil_day:body-mass:body-mass:weekday_vs_weekend_observed',
      'same_civil_day:diastolic-pressure:diastolic-pressure:weekday_vs_weekend_observed',
      'same_civil_day:systolic-pressure:systolic-pressure:weekday_vs_weekend_observed',
    ]);
    await expect(reader(plans[0]!, scope, request)).resolves.toEqual({
      status: 'non-comparable',
    });
    current = false;
    await expect(
      reader(plans[0]!, scope, { signal, isCurrent: () => true }),
    ).resolves.toEqual({ status: 'denied' });
  } finally {
    f.close();
  }
});
