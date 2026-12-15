import { createRecordRepository } from '@orot/storage';
import { healthPatternPlanFor } from '../../../healthEvidence/healthContext/healthPatternCatalog';
import { compareHealthPattern } from '../../../healthEvidence/healthContext/healthPatternComparison';
import { eligibleHealthPatternPlans } from '../../../healthEvidence/healthContext/healthPatternEligibility';
import { readCommittedHealthPatternRecommendations } from '../../../healthEvidence/healthContext/healthPatternSummary';
import { workoutPressurePlan } from '../../../healthEvidence/healthContext/healthPatternWorkoutPressureCohorts';
import { createHealthContextReader } from '../../../healthEvidence/healthContext/reader';
import { initializeMemoryOnlyTempStore } from '../../../storage/memoryOnlyTempStore';
import { openFinalSaveSqlite } from '../../../storage/testSupport/finalSaveSqlite';
import {
  prepareReportDatabase,
  reportObservation,
} from '../testSupport/dailyReportFailureStageFixtures';
import { createSelectedPatternWorkoutPressureReader } from '../selectedPatternWorkoutPressureReader';

const at = (day: number, hour: number, minute = '00') =>
  `2035-01-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:${minute}:00Z`;
const plans = [
  'workout-active-minutes',
  'workout-elapsed-minutes',
  'workout-sessions',
].flatMap(metric =>
  ['systolic-pressure', 'diastolic-pressure'].map(pressure =>
    healthPatternPlanFor(
      metric,
      pressure,
      'same_civil_day',
      'lower_vs_upper_observed',
    )!,
  ),
);

test('same-day and following-day workout pressure questions keep exact distinct cohorts', async () => {
  const f = openFinalSaveSqlite(true);
  try {
    await prepareReportDatabase(f.database);
    await initializeMemoryOnlyTempStore(f.database);
    const repository = createRecordRepository(f.database);
    const provenance = (sensor: string, id: string) => ({
      ...reportObservation.provenance,
      origin: 'imported' as const,
      source: {
        system: 'healthkit',
        sourceIdentifier: sensor,
        productType: 'test',
      },
      sourceRecordIds: [id],
    });
    for (let day = 1; day <= 8; day++) {
      for (let index = 0; index < day; index++) {
        const from = at(day, 6 + index);
        const through = at(day, 6 + index, '30');
        const id = `workout-${day}-${index}`;
        await repository.put('health_observation', {
          ...reportObservation,
          id,
          concept: 'workout_duration',
          effectiveAt: from,
          recordedAt: from,
          ingestedAt: through,
          endedAt: through,
          value: { kind: 'quantity', unit: 'min', amount: 10 },
          workout: { activityName: 'running', activityType: 37 },
          provenance: provenance('synthetic.watch', id),
        });
      }
      for (const [component, baseline] of [
        ['systolic', 110],
        ['diastolic', 60],
      ] as const) {
        const id = `bp-${component}-${day}`;
        const stamp = at(day, 16);
        await repository.put('health_observation', {
          ...reportObservation,
          id,
          concept: `blood pressure ${component}`,
          effectiveAt: stamp,
          recordedAt: stamp,
          ingestedAt: stamp,
          value: { kind: 'quantity', unit: 'mmHg', amount: baseline + day },
          provenance: provenance('synthetic.cuff', id),
        });
      }
    }

    const scope = {
      window: {
        fromInclusive: at(1, 0),
        toExclusive: at(10, 0),
        timeZone: 'UTC',
      },
    };
    const signal = new AbortController().signal;
    let active = false;
    const canSelect = (plan: (typeof plans)[number]) =>
      Boolean(workoutPressurePlan(plan));
    const read = createSelectedPatternWorkoutPressureReader(f.database, {
      isCurrent: () => active,
      protectedDataAvailable: async () => active,
    });
    const run = (plan: (typeof plans)[number]) =>
      read(plan, scope, { signal, isCurrent: () => active });
    const summaryReader = createHealthContextReader(f.database);
    const suggest = () =>
      readCommittedHealthPatternRecommendations(summaryReader, {
        window: scope.window,
        signal,
        current: () => active,
        protectedDataAvailable: async () => active,
        canSelectAdditionalPlan: canSelect,
      });
    expect(await run(plans[0]!)).toEqual({ status: 'denied' });
    active = true;
    const summary = await suggest();
    const eligible = eligibleHealthPatternPlans(summary);
    if (summary.status !== 'ready') throw Error(summary.status);
    for (const plan of plans) {
      expect(eligible).toContain(plan);
      expect(summary.availability).toContainEqual(
        expect.objectContaining({
          planId: plan.id,
          selectedReferenceCount: 44,
        }),
      );
      const selected = await run(plan);
      if (selected.status !== 'ready') throw Error(selected.status);
      expect(
        compareHealthPattern(plan, selected.exposure, selected.outcome),
      ).toMatchObject({
        status: 'no_meaningful_difference',
        outcomeDifference: 4,
      });
      const perSession =
        plan.exposure === 'workout-active-minutes'
          ? 10
          : plan.exposure === 'workout-elapsed-minutes'
            ? 30
            : 1;
      expect(selected.exposure.observations.map(point => point.value)).toEqual(
        Array.from({ length: 8 }, (_, index) => (index + 1) * perSession),
      );
      expect(selected.outcome.observations).toHaveLength(8);
      expect(selected.outcome.observations[0]!.references).toHaveLength(1);
      expect(
        selected.registry.resolve(
          selected.outcome.observations[0]!.references[0]!,
        )?.evidenceId,
      ).toBe(
        plan.outcome === 'systolic-pressure'
          ? 'bp-systolic-1'
          : 'bp-diastolic-1',
      );
    }

    const nextPlans = plans.map(plan =>
      healthPatternPlanFor(
        plan.exposure,
        plan.outcome,
        'following_civil_day',
        plan.group,
      )!,
    );
    expect(nextPlans.every(plan => eligible.includes(plan))).toBe(true);
    for (const plan of nextPlans) {
      expect(summary.availability).toContainEqual(
        expect.objectContaining({
          planId: plan.id,
          selectedReferenceCount: 30,
        }),
      );
      const selected = await run(plan);
      if (selected.status !== 'ready') throw Error(selected.status);
      expect(selected.exposure.observations).toHaveLength(7);
      expect(selected.outcome.observations).toHaveLength(7);
      const first = selected.outcome.observations[0]!.references[0]!;
      expect(selected.registry.resolve(first)?.evidenceId).toBe(
        plan.outcome === 'systolic-pressure'
          ? 'bp-systolic-2'
          : 'bp-diastolic-2',
      );
      const compared = compareHealthPattern(
        plan,
        selected.exposure,
        selected.outcome,
      );
      if (compared.status !== 'no_meaningful_difference')
        throw Error(compared.status);
      expect(compared.outcomeDifference).toBe(4);
      expect(
        [...compared.lower.pairs, ...compared.upper.pairs].flatMap(pair => [
          ...pair.exposureReferences,
          ...pair.outcomeReferences,
        ]),
      ).toHaveLength(30);
    }
    const next = await run(nextPlans[0]!);
    if (next.status !== 'ready') throw Error(next.status);
    await repository.delete('health_observation', 'bp-diastolic-8');
    expect(await next.reproveScope(signal)).toBe(false);

    expect(eligibleHealthPatternPlans(await suggest())).not.toContain(plans[0]);
    const after = await run(plans[0]!);
    if (after.status === 'ready') {
      expect(
        compareHealthPattern(plans[0]!, after.exposure, after.outcome).status,
      ).toBe('needs_data');
    } else {
      expect(after.status).toBe('non-comparable');
    }
  } finally {
    f.close();
  }
});
