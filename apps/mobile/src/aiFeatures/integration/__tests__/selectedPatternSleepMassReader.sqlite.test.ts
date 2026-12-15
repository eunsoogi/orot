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

const at = (day: number, time: string) =>
  `2035-01-${String(day).padStart(2, '0')}T${time}:00Z`;
const plans = [
  ['asleep-duration', 'lower_vs_upper_observed'],
  ['bedtime-clock', 'earlier_vs_later_observed'],
  ['wake-clock', 'earlier_vs_later_observed'],
].map(([exposure, group]) =>
  healthPatternPlanFor(exposure, 'body-mass', 'following_civil_day', group)!,
);

test('qualified sleep-to-next-day weight uses an actual exact singleton, not the prior day or an average', async () => {
  const f = openFinalSaveSqlite(true);
  try {
    await prepareReportDatabase(f.database);
    await initializeMemoryOnlyTempStore(f.database);
    const repository = createRecordRepository(f.database);
    const provenance = (sourceIdentifier: string, id: string) => ({
      ...reportObservation.provenance,
      origin: 'imported' as const,
      sourceRecordIds: [id],
      source: {
        system: 'healthkit',
        sourceIdentifier,
        productType: 'synthetic',
      },
    });
    const weight = async (day: number, id = 'mass-' + day, time = '13:00') => {
      const stamp = at(day, time);
      await repository.put('health_observation', {
        ...reportObservation,
        id,
        concept: 'body_mass',
        effectiveAt: stamp,
        recordedAt: stamp,
        ingestedAt: stamp,
        value: { kind: 'quantity', unit: 'kg', amount: 50 + day },
        provenance: provenance('synthetic.scale', id),
      });
    };
    await weight(2); // A prior-day reading is not paired with that evening's sleep.
    for (let day = 2; day <= 7; day++) {
      const from = at(day, `22:0${day}`);
      const through = at(day + 1, `0${day}:00`);
      const id = 'sleep-' + day;
      await repository.put('health_observation', {
        ...reportObservation,
        id,
        concept: 'HKCategoryTypeIdentifierSleepAnalysis',
        observationKind: 'other',
        effectiveAt: from,
        recordedAt: from,
        ingestedAt: through,
        endedAt: through,
        value: { kind: 'text', text: '3' },
        provenance: provenance('synthetic.watch', id),
      });
      await weight(day + 1);
    }
    const scope = {
      window: {
        fromInclusive: at(1, '00:00'),
        toExclusive: at(10, '00:00'),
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
    const prepared = await suggest();
    const eligible = eligibleHealthPatternPlans(prepared);
    for (const plan of plans) {
      expect(eligible).toContain(plan);
      if (prepared.status !== 'ready') throw Error('summary not ready');
      expect(prepared.availability).toContainEqual(
        expect.objectContaining({
          planId: plan.id,
          selectedReferenceCount: 12,
        }),
      );
      const selected = await run(plan);
      if (selected.status !== 'ready') throw Error(selected.status);
      expect(
        compareHealthPattern(plan, selected.exposure, selected.outcome),
      ).toMatchObject({ status: 'difference', outcomeDifference: 3 });
      expect(selected.outcome.observations.map(point => point.value)).toEqual([
        53, 54, 55, 56, 57, 58,
      ]);
      expect(selected.outcome.observations).toHaveLength(6);
    }
    await weight(8, 'ambiguous-second-point', '15:00');
    expect(eligibleHealthPatternPlans(await suggest())).not.toContain(plans[0]);
    const after = await run(plans[0]!);
    if (after.status === 'ready') {
      expect(
        compareHealthPattern(plans[0]!, after.exposure, after.outcome).status,
      ).not.toBe('difference');
    } else {
      expect(after.status).toBe('non-comparable');
    }
  } finally {
    f.close();
  }
});
