import { createRecordRepository } from '@orot/storage';
import { healthPatternPlanFor } from '../../../healthEvidence/healthContext/healthPatternCatalog';
import { compareHealthPattern } from '../../../healthEvidence/healthContext/healthPatternComparison';
import { eligibleHealthPatternPlans } from '../../../healthEvidence/healthContext/healthPatternEligibility';
import { readCommittedHealthPatternRecommendations } from '../../../healthEvidence/healthContext/healthPatternSummary';
import { createHealthContextReader } from '../../../healthEvidence/healthContext/reader';
import { initializeMemoryOnlyTempStore } from '../../../storage/memoryOnlyTempStore';
import { openFinalSaveSqlite } from '../../../storage/testSupport/finalSaveSqlite';
import {
  prepareReportDatabase,
  reportObservation,
} from '../testSupport/dailyReportFailureStageFixtures';
import {
  createSelectedPatternQuantityReader,
  supportsSelectedHealthPatternPlan,
} from '../selectedPatternQuantityReader';

const at = (day: number, hour: number, minute = '00') =>
  `2035-01-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:${minute}:00Z`;
const plans = [
  'workout-active-minutes',
  'workout-elapsed-minutes',
  'workout-sessions',
].map(metric =>
  healthPatternPlanFor(
    metric,
    'body-mass',
    'following_civil_day',
    'lower_vs_upper_observed',
  )!,
);
test('three workout comparisons use next civil day mass and exclude the partial end of the window', async () => {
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
        const from = at(day, 6 + day + index);
        const through = at(day, 6 + day + index, '30');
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
      const id = `weight-${day + 1}`;
      const stamp = at(day + 1, 16);
      await repository.put('health_observation', {
        ...reportObservation,
        id,
        concept: 'body_mass',
        effectiveAt: stamp,
        recordedAt: stamp,
        ingestedAt: stamp,
        value: { kind: 'quantity', unit: 'kg', amount: 60 + day },
        provenance: provenance('synthetic.scale', id),
      });
    }

    const scope = {
      window: {
        fromInclusive: at(1, 0),
        toExclusive: at(9, 18),
        timeZone: 'UTC',
      },
    };
    const signal = new AbortController().signal;
    let active = false;

    const read = createSelectedPatternQuantityReader(f.database, {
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
        canSelectAdditionalPlan: supportsSelectedHealthPatternPlan,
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
          selectedReferenceCount: 30,
        }),
      );
      const selected = await run(plan);
      if (selected.status !== 'ready') throw Error(selected.status);
      expect(
        compareHealthPattern(plan, selected.exposure, selected.outcome),
      ).toMatchObject({
        outcomeDifference: 4,
      });
      const perSession =
        plan.exposure === 'workout-active-minutes'
          ? 10
          : plan.exposure === 'workout-elapsed-minutes'
            ? 30
            : 1;
      expect(selected.exposure.observations.map(point => point.value)).toEqual(
        Array.from({ length: 7 }, (_, index) => (index + 1) * perSession),
      );
      expect(selected.outcome.observations).toHaveLength(7);
      expect(selected.outcome.observations[0]!.references).toHaveLength(1);
      expect(
        selected.registry.resolve(
          selected.outcome.observations[0]!.references[0]!,
        )?.evidenceId,
      ).toBe('weight-2');
    }
    const clockPlans = ['workout-start-clock', 'workout-end-clock'].map(
      metric =>
        healthPatternPlanFor(
          metric,
          'body-mass',
          'following_civil_day',
          'earlier_vs_later_observed',
        )!,
    );
    for (const clock of clockPlans) {
      expect(eligible).toContain(clock);
      expect(summary.availability).toContainEqual(
        expect.objectContaining({
          planId: clock.id,
          selectedReferenceCount: 30,
        }),
      );
      const selected = await run(clock);
      if (selected.status !== 'ready') throw Error(selected.status);
      expect(selected.exposure.unit).toBe('local-minute');
      const first = selected.exposure.observations[0]!;
      expect(first.value).toBeUndefined();
      expect(first.from).toBe(at(1, 7));
      expect(first.through).toBe(at(1, 7, '30'));
      expect(selected.outcome.observations).toHaveLength(7);
      expect(
        selected.registry.resolve(
          selected.outcome.observations[0]!.references[0]!,
        )?.evidenceId,
      ).toBe('weight-2');
      const compared = compareHealthPattern(
        clock,
        selected.exposure,
        selected.outcome,
      );
      if (
        compared.status !== 'difference' &&
        compared.status !== 'no_meaningful_difference'
      )
        throw Error(compared.status);
      expect(
        [...compared.lower.pairs, ...compared.upper.pairs].flatMap(pair => [
          ...pair.exposureReferences,
          ...pair.outcomeReferences,
        ]),
      ).toHaveLength(30);
    }
    await repository.delete('health_observation', 'weight-8');
    await repository.delete('health_observation', 'weight-7');
    expect(eligibleHealthPatternPlans(await suggest())).not.toContain(plans[0]);
    expect(await run(plans[0]!)).toEqual({ status: 'non-comparable' });
  } finally {
    f.close();
  }
});
