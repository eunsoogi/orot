import {
  modelWireWithoutSelectedPeriod,
  syntheticHealthPatternTools,
} from '../testSupport/healthPatternToolsFixture';
import { createHealthContextReader } from '../../../healthEvidence/healthContext/reader';
import {
  readCommittedHealthPatternRecommendations,
  confirmHealthPatternRecommendationGeneration,
} from '../../../healthEvidence/healthContext/healthPatternSummary';
import { eligibleHealthPatternPlans } from '../../../healthEvidence/healthContext/healthPatternEligibility';
import { createRecordRepository } from '@orot/storage';
import { compareHealthPattern } from '../../../healthEvidence/healthContext/healthPatternComparison';
import { healthPatternPlanFor } from '../../../healthEvidence/healthContext/healthPatternCatalog';
import { readHealthPatternStepMembership } from '../../../healthEvidence/healthContext/healthPatternStepAggregate';
import { stepWorkoutAvailability } from '../../../healthEvidence/healthContext/healthPatternStepWorkoutCohorts';
import { readHealthPatternWorkoutDays } from '../../../healthEvidence/healthContext/healthPatternWorkoutAggregate';
import { healthContextDays } from '../../../healthEvidence/healthContext/window';
import { initializeMemoryOnlyTempStore } from '../../../storage/memoryOnlyTempStore';
import { openFinalSaveSqlite } from '../../../storage/testSupport/finalSaveSqlite';
import { requireSelectedAi } from '../provider';
import { createSelectedHealthPatternService } from '../selectedHealthPatternService';
import {
  createSelectedPatternQuantityReader,
  supportsSelectedHealthPatternPlan,
} from '../selectedPatternQuantityReader';
import {
  prepareReportDatabase,
  reportObservation,
  reportProvider,
  selectedReportProvider,
} from '../testSupport/dailyReportFailureStageFixtures';

const at = (day: number, hour: string) =>
  `2035-01-${String(day).padStart(2, '0')}T${hour}:00Z`;

test('canonical Steps→workout cohorts publish one Steps group and exact original workouts per admitted date', async () => {
  const f = openFinalSaveSqlite(true);
  try {
    await prepareReportDatabase(f.database);
    await initializeMemoryOnlyTempStore(f.database);
    const records = createRecordRepository(f.database);
    for (let day = 1; day <= 8; day++) {
      const provenance = {
        ...reportObservation.provenance,
        origin: 'imported' as const,
        source: {
          system: 'healthkit',
          sourceIdentifier: 'synthetic.source',
          productType: 'Synthetic Watch',
        },
      };
      for (const slot of [0, 1]) {
        const id = `step-${day}-${slot}`;
        const start = at(day, slot ? '12:00' : '08:00');
        const end = at(day, slot ? '13:00' : '09:00');
        await records.put('health_observation', {
          ...reportObservation,
          id,
          concept: 'step_count',
          effectiveAt: start,
          recordedAt: start,
          endedAt: end,
          ingestedAt: end,
          provenance: { ...provenance, sourceRecordIds: [id] },
          value: {
            kind: 'quantity',
            amount: day > 4 ? 800 + day : day,
            unit: 'count',
          },
        });
      }
      for (const slot of day > 4 ? [0, 1] : [0]) {
        const id = `workout-${day}-${slot}`;
        const start = at(day, slot ? '17:00' : '15:00');
        const end = at(day, slot ? '18:00' : '16:00');
        await records.put('health_observation', {
          ...reportObservation,
          id,
          concept: 'workout_duration',
          effectiveAt: start,
          recordedAt: start,
          endedAt: end,
          ingestedAt: end,
          provenance: { ...provenance, sourceRecordIds: [id] },
          value: { kind: 'quantity', amount: 30, unit: 'min' },
          workout: { activityName: 'running', activityType: 37 },
        });
      }
    }
    const scope = {
      window: {
        fromInclusive: at(1, '00:00'),
        toExclusive: at(9, '00:00'),
        timeZone: 'UTC',
      },
    };
    const days = healthContextDays(scope.window);
    const projected = await stepWorkoutAvailability(
      {
        stepMembership: await readHealthPatternStepMembership(f.database, days),
        workoutDays: await readHealthPatternWorkoutDays(f.database, days),
      },
      2048,
      supportsSelectedHealthPatternPlan,
    );
    expect(projected).toHaveLength(3);
    expect(projected.every(plan => plan.selectedReferenceCount === 20)).toBe(
      true,
    );
    const plan = healthPatternPlanFor(
      'steps',
      'workout-active-minutes',
      'same_civil_day',
      'lower_vs_upper_observed',
    )!;
    let current = true;
    const owns = () => current;
    const signal = new AbortController().signal;
    const prepared = await readCommittedHealthPatternRecommendations(
      createHealthContextReader(f.database),
      {
        window: scope.window,
        signal,
        current: owns,
        protectedDataAvailable: async () => owns(),
        canSelectAdditionalPlan: supportsSelectedHealthPatternPlan,
      },
    );
    expect(await confirmHealthPatternRecommendationGeneration(prepared)).toBe(
      true,
    );
    expect(
      eligibleHealthPatternPlans(prepared).filter(
        item =>
          item.exposure === 'steps' && item.outcome.startsWith('workout-'),
      ),
    ).toHaveLength(3);
    const read = createSelectedPatternQuantityReader(f.database, {
      isCurrent: owns,
      protectedDataAvailable: async () => owns(),
    });
    const chosen = await read(plan, scope, { signal, isCurrent: owns });
    if (chosen.status !== 'ready')
      throw Error(
        'Missing protected Step/Workout comparison: ' + chosen.status,
      );
    expect(
      compareHealthPattern(plan, chosen.exposure, chosen.outcome),
    ).toMatchObject({
      status: 'difference',
      outcomeDifference: 30,
    });
    expect(
      chosen.exposure.observations.every(
        day => day.references.length === 1 && day.count === 2,
      ),
    ).toBe(true);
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
    const question = { plan, question: 'Synthetic recorded days' };
    expect(
      service.prepare({
        question,
        window: scope.window,
        isCurrent: owns,
        readSelectedSeries: read,
      }),
    ).toBe(true);
    const result = await service.launch(question, { signal, isCurrent: owns });
    if (result.status !== 'ready')
      throw Error('Missing actual comparison result: ' + result.status);
    expect(result.references).toHaveLength(20);
    expect(
      modelWireWithoutSelectedPeriod(generate.mock.calls, scope.window),
    ).not.toMatch(/step-1-0|synthetic.source|2035-01-/);
    const day = result.references.find(ref => ref.unit === 'count')!;
    expect(
      await service.openSource(result, day, { signal, isCurrent: owns }),
    ).toMatchObject({ status: 'available' });
    await records.delete('health_observation', 'step-1-0');
    expect(await confirmHealthPatternRecommendationGeneration(prepared)).toBe(
      false,
    );
    expect(
      await service.openSource(result, day, { signal, isCurrent: owns }),
    ).toMatchObject({ status: 'changed' });
    current = false;
    expect(await chosen.reproveSourceOwner(signal)).toBe(false);
  } finally {
    f.close();
  }
});
