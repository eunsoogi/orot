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

test('selected sleep/workout comparisons reprove exactly matched original sources', async () => {
  const f = openFinalSaveSqlite(true);
  try {
    await prepareReportDatabase(f.database);
    await initializeMemoryOnlyTempStore(f.database);
    const repository = createRecordRepository(f.database);
    for (let day = 2; day <= 8; day++) {
      const workoutStart = at(day, '16:00');
      const workoutEnd = at(day, '17:30');
      const provenance = {
        ...reportObservation.provenance,
        origin: 'imported' as const,
        source: {
          system: 'healthkit',
          sourceIdentifier: 'synthetic.watch',
          productType: 'watch',
        },
      };
      await repository.put('health_observation', {
        ...reportObservation,
        id: 'workout-' + day,
        concept: 'workout_duration',
        effectiveAt: workoutStart,
        recordedAt: workoutStart,
        endedAt: workoutEnd,
        ingestedAt: workoutEnd,
        value: { kind: 'quantity', unit: 'min', amount: day * 7 },
        workout: { activityName: 'running', activityType: 37 },
        provenance: {
          ...provenance,
          sourceRecordIds: ['workout-source-' + day],
        },
      });
      if (day < 8) {
        const sleepStart = at(day, '22:00');
        const sleepEnd = at(day + 1, `0${day}:00`);
        await repository.put('health_observation', {
          ...reportObservation,
          id: 'sleep-' + day,
          concept: 'HKCategoryTypeIdentifierSleepAnalysis',
          observationKind: 'other',
          effectiveAt: sleepStart,
          recordedAt: sleepStart,
          endedAt: sleepEnd,
          ingestedAt: sleepEnd,
          value: { kind: 'text', text: '3' },
          provenance: {
            ...provenance,
            sourceRecordIds: ['sleep-source-' + day],
          },
        });
      }
    }
    const scope = {
      window: {
        fromInclusive: at(1, '00:00'),
        toExclusive: at(10, '00:00'),
        timeZone: 'UTC',
      },
    };
    const following = healthPatternPlanFor(
      'asleep-duration',
      'workout-active-minutes',
      'following_civil_day',
      'lower_vs_upper_observed',
    )!;
    const prior = healthPatternPlanFor(
      'workout-active-minutes',
      'asleep-duration',
      'same_night',
      'lower_vs_upper_observed',
    )!;
    expect(supportsSelectedHealthPatternPlan(following)).toBe(true);
    expect(supportsSelectedHealthPatternPlan(prior)).toBe(true);
    let active = false;
    let opened = '';
    f.hooks.afterStatement = sql => {
      opened += sql;
    };
    const signal = new AbortController().signal;
    const reader = createSelectedPatternQuantityReader(f.database, {
      isCurrent: () => active,
      protectedDataAvailable: async () => active,
    });
    await expect(
      reader(following, scope, { signal, isCurrent: () => true }),
    ).resolves.toEqual({ status: 'denied' });
    expect(opened).not.toContain('member_id');
    active = true;
    const result = await reader(following, scope, {
      signal,
      isCurrent: () => active,
    });
    if (result.status !== 'ready')
      throw Error('Missing selected canonical comparison: ' + result.status);
    expect(
      compareHealthPattern(following, result.exposure, result.outcome),
    ).toMatchObject({
      status: 'difference',
      outcomeDifference: 21,
    });
    expect(result.exposure.observations).toHaveLength(6);
    expect(result.outcome.observations).toHaveLength(6);
    const firstRef = result.outcome.observations[0]!.references[0]!;
    expect(result.registry.resolve(firstRef)?.evidenceId).toBe('workout-3');
    expect(await result.registry.revalidateEvidence([firstRef], signal)).toBe(
      true,
    );
    const sameNight = await reader(prior, scope, {
      signal,
      isCurrent: () => active,
    });
    if (sameNight.status !== 'ready')
      throw Error('Missing same-night comparison: ' + sameNight.status);
    expect(
      compareHealthPattern(prior, sameNight.exposure, sameNight.outcome),
    ).toMatchObject({
      status: 'difference',
      outcomeDifference: 10800,
    });
    const proof = await readCommittedHealthPatternRecommendations(
      createHealthContextReader(f.database),
      {
        window: scope.window,
        signal,
        current: () => active,
        protectedDataAvailable: async () => active,
        canSelectAdditionalPlan: supportsSelectedHealthPatternPlan,
      },
    );
    expect(await confirmHealthPatternRecommendationGeneration(proof)).toBe(
      true,
    );
    expect(proof).toMatchObject({
      status: 'ready',
      availability: expect.arrayContaining([
        expect.objectContaining({
          planId: following.id,
          selectedReferenceCount: 12,
        }),
        expect.objectContaining({
          planId: prior.id,
          selectedReferenceCount: 12,
        }),
      ]),
    });
    expect(eligibleHealthPatternPlans(proof)).toEqual(
      expect.arrayContaining([following, prior]),
    );
    const provider = reportProvider(
      JSON.stringify({
        type: 'result',
        value: { presentation: 'difference-first' },
        citations: ['e1'],
      }),
    );
    const generate = jest.spyOn(provider, 'generate');
    const authorize = jest.fn(async () => 'authorized' as const);
    const analysis = createSelectedHealthPatternService({
      selectedAi: async () =>
        requireSelectedAi(selectedReportProvider(provider)),
      consent: { authorize },
      tools: syntheticHealthPatternTools(),
    });
    const question = {
      plan: following,
      question: 'Actual selected sleep and exercise test',
    };
    const info = { signal, isCurrent: () => active };
    expect(
      analysis.prepare({
        question,
        window: scope.window,
        isCurrent: info.isCurrent,
        readSelectedSeries: reader,
      }),
    ).toBe(true);
    expect(generate).not.toHaveBeenCalled();
    const answer = await analysis.launch(question, info);
    expect(answer).toMatchObject({
      status: 'ready',
      presentation: 'difference-first',
      comparison: { outcomeDifference: 21 },
    });
    if (answer.status !== 'ready')
      throw Error('Missing common analysis answer');
    expect(answer.references).toHaveLength(12);
    expect(generate).toHaveBeenCalledTimes(1);
    expect(authorize).not.toHaveBeenCalled();
    expect(
      modelWireWithoutSelectedPeriod(generate.mock.calls, scope.window),
    ).not.toMatch(/workout-3|synthetic.watch|2035-01-/);
    const retained = answer.references[0]!;
    expect(await analysis.openSource(answer, retained, info)).not.toEqual({
      status: 'changed',
    });
    await repository.delete('health_observation', 'workout-3');
    expect(await result.reproveScope(signal)).toBe(false);
    expect(await confirmHealthPatternRecommendationGeneration(proof)).toBe(
      false,
    );
    expect(await result.registry.revalidateEvidence([firstRef], signal)).toBe(
      false,
    );
    active = false;
    expect(await result.reproveSourceOwner(signal)).toBe(false);
  } finally {
    f.close();
  }
});
