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
const metrics = [
  'workout-active-minutes',
  'workout-elapsed-minutes',
  'workout-sessions',
] as const;
test.each([
  ['populated', [1, 3, 5, 6, 7, 8, 12, 13, 14, 20]],
  ['one day per group', [1, 6]],
  ['no observed weekend', [1, 3]],
] as const)(
  'weekday/weekend workout evidence: %s',
  async (scenario, observed) => {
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
      for (const day of observed) {
        const count = [6, 7, 13, 14].includes(day) ? 2 : 1;
        for (let index = 0; index < count; index++) {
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
      }

      const scope = {
        window: {
          fromInclusive: at(1, 0),
          toExclusive: at(20, 18),
          timeZone: 'UTC',
        },
      };
      const signal = new AbortController().signal;
      let active = false;

      const read = createSelectedPatternQuantityReader(f.database, {
        isCurrent: () => active,
        protectedDataAvailable: async () => active,
      });
      const run = (
        plan: NonNullable<ReturnType<typeof healthPatternPlanFor>>,
      ) => read(plan, scope, { signal, isCurrent: () => active });
      const summaryReader = createHealthContextReader(f.database);
      const suggest = () =>
        readCommittedHealthPatternRecommendations(summaryReader, {
          window: scope.window,
          signal,
          current: () => active,
          protectedDataAvailable: async () => active,
          canSelectAdditionalPlan: supportsSelectedHealthPatternPlan,
        });
      const plans = metrics.map(metric => {
        const plan = healthPatternPlanFor(
          metric,
          metric,
          'same_civil_day',
          'weekday_vs_weekend_observed',
        );
        if (!plan) throw Error(metric);
        return plan;
      });
      expect(await run(plans[0]!)).toEqual({ status: 'denied' });
      active = true;
      const summary = await suggest();
      if (summary.status !== 'ready') throw Error(summary.status);
      const eligible = eligibleHealthPatternPlans(summary);
      for (const plan of plans) {
        if (scenario !== 'populated') {
          const selected = await run(plan);
          if (scenario === 'no observed weekend') {
            expect(eligible).not.toContain(plan);
            if (selected.status === 'ready') {
              expect(
                compareHealthPattern(plan, selected.exposure, selected.outcome),
              ).toEqual({ status: 'needs_data' });
            } else {
              expect(selected.status).toBe('non-comparable');
            }
            continue;
          }
          expect(eligible).toContain(plan);
          expect(summary.availability).toContainEqual(
            expect.objectContaining({
              planId: plan.id,
              lowerCount: 1,
              upperCount: 1,
            }),
          );
          if (selected.status !== 'ready') throw Error(selected.status);
          const comparison = compareHealthPattern(
            plan,
            selected.exposure,
            selected.outcome,
          );
          if (
            comparison.status !== 'difference' &&
            comparison.status !== 'no_meaningful_difference'
          )
            throw Error(comparison.status);
          const perSession =
            plan.exposure === 'workout-active-minutes'
              ? 10
              : plan.exposure === 'workout-elapsed-minutes'
                ? 30
                : 1;
          expect(comparison.lower.mean).toBe(perSession);
          expect(comparison.upper.mean).toBe(2 * perSession);
          expect(comparison.lower.pairs).toHaveLength(1);
          expect(comparison.upper.pairs).toHaveLength(1);
          expect(
            selected.exposure.observations.flatMap(point =>
              point.references.map(
                ref => selected.registry.resolve(ref)?.evidenceId,
              ),
            ),
          ).toEqual(['workout-1-0', 'workout-6-0', 'workout-6-1']);
          continue;
        }
        expect(eligible).toContain(plan);
        expect(summary.availability).toContainEqual(
          expect.objectContaining({
            planId: plan.id,
            lowerCount: 5,
            upperCount: 4,
            selectedReferenceCount: 13,
          }),
        );
        const selected = await run(plan);
        if (selected.status !== 'ready') throw Error(selected.status);
        const perSession =
          plan.exposure === 'workout-active-minutes'
            ? 10
            : plan.exposure === 'workout-elapsed-minutes'
              ? 30
              : 1;
        expect(
          selected.exposure.observations.map(point => point.value),
        ).toEqual([1, 1, 1, 2, 2, 1, 1, 2, 2].map(value => value * perSession));
        expect(
          compareHealthPattern(plan, selected.exposure, selected.outcome),
        ).toMatchObject({
          lower: { mean: perSession },
          upper: { mean: 2 * perSession },
        });
        const point = selected.exposure.observations[3]!;
        expect(
          point.references.map(
            ref => selected.registry.resolve(ref)?.evidenceId,
          ),
        ).toEqual(['workout-6-0', 'workout-6-1']);
      }
      active = false;
      expect(await run(plans[0]!)).toEqual({ status: 'denied' });
    } finally {
      f.close();
    }
  },
);
