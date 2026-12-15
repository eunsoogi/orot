import { createRecordRepository } from '@orot/storage';
import { healthPatternPlanFor } from '../../../healthEvidence/healthContext/healthPatternCatalog';
import { compareHealthPattern } from '../../../healthEvidence/healthContext/healthPatternComparison';
import { createHealthContextReader } from '../../../healthEvidence/healthContext/reader';
import { readCommittedHealthPatternRecommendations } from '../../../healthEvidence/healthContext/healthPatternSummary';
import { eligibleHealthPatternPlans } from '../../../healthEvidence/healthContext/healthPatternEligibility';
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

const at = (i: number, time: string) =>
  `2035-01-${String(i).padStart(2, '0')}T${time}:00Z`;

test('complete stages use next-day Steps only while exact same-source scoring remains unambiguous', async () => {
  const f = openFinalSaveSqlite(true);
  try {
    await prepareReportDatabase(f.database);
    await initializeMemoryOnlyTempStore(f.database);
    const repository = createRecordRepository(f.database);
    const putSteps = async (
      day: number,
      id: string,
      amount: number,
      from: string,
      to: string,
    ) => {
      const start = at(day, from);
      const end = at(day, to);
      await repository.put('health_observation', {
        ...reportObservation,
        id,
        concept: 'step_count',
        effectiveAt: start,
        recordedAt: start,
        endedAt: end,
        ingestedAt: end,
        value: { kind: 'quantity', amount, unit: 'count' },
        provenance: {
          ...reportObservation.provenance,
          origin: 'imported',
          source: {
            system: 'healthkit',
            sourceIdentifier: 'steps.sensor',
            productType: 'phone',
          },
          sourceRecordIds: [id],
        },
      });
    };
    const putSleep = async (
      id: string,
      stage: string,
      start: string,
      end: string,
    ) =>
      repository.put('health_observation', {
        ...reportObservation,
        id,
        concept: 'HKCategoryTypeIdentifierSleepAnalysis',
        observationKind: 'other',
        effectiveAt: start,
        recordedAt: start,
        endedAt: end,
        ingestedAt: end,
        value: { kind: 'text', text: stage },
        provenance: {
          ...reportObservation.provenance,
          origin: 'imported',
          source: {
            system: 'healthkit',
            sourceIdentifier: 'sleep.sensor',
            productType: 'watch',
          },
          sourceRecordIds: [id],
        },
      });
    for (let night = 2; night <= 7; night++) {
      await putSleep(
        'core-' + night,
        'asleepCore',
        at(night, '22:00'),
        at(night + 1, '00:00'),
      );
      const mid = at(night + 1, '00:' + String(night * 5).padStart(2, '0'));
      const wake = at(
        night + 1,
        '01:' + String(night * 10 - 20).padStart(2, '0'),
      );
      await putSleep(
        'deep-' + night,
        'asleepDeep',
        at(night + 1, '00:00'),
        mid,
      );
      await putSleep('rem-' + night, 'asleepREM', mid, wake);
      await putSteps(
        night + 1,
        'steps-' + night,
        night * 800,
        '08:00',
        '09:00',
      );
    }
    const window = {
      fromInclusive: at(1, '00:00'),
      toExclusive: at(12, '00:00'),
      timeZone: 'UTC',
    };
    const scope = { window };
    const signal = new AbortController().signal;
    const input = { signal, isCurrent: () => true };
    const owner = {
      isCurrent: input.isCurrent,
      protectedDataAvailable: async () => true,
    };
    const reader = createSelectedPatternQuantityReader(f.database, owner);
    const summarize = () =>
      readCommittedHealthPatternRecommendations(
        createHealthContextReader(f.database),
        {
          window,
          signal,
          current: input.isCurrent,
          protectedDataAvailable: owner.protectedDataAvailable,
          canSelectAdditionalPlan: supportsSelectedHealthPatternPlan,
        },
      );
    const plans = (['deep-sleep-duration', 'rem-sleep-duration'] as const).map(
      metric =>
        healthPatternPlanFor(
          metric,
          'steps',
          'following_civil_day',
          'lower_vs_upper_observed',
        )!,
    );
    expect(eligibleHealthPatternPlans(await summarize())).toEqual(
      expect.arrayContaining(plans),
    );
    for (const plan of plans) {
      const result = await reader(plan, scope, input);
      if (result.status !== 'ready')
        throw Error('Expected selected stages: ' + result.status);
      expect(
        compareHealthPattern(plan, result.exposure, result.outcome),
      ).toMatchObject({ status: 'difference', outcomeDifference: 2400 });
      expect(result.exposure.observations[0]?.references).toHaveLength(3);
    }
    const ordinary = healthPatternPlanFor(
      'asleep-duration',
      'steps',
      'following_civil_day',
      'lower_vs_upper_observed',
    )!;
    for (const stage of [
      'awake',
      'unsupported',
      'asleepUnspecified',
      'asleepREM',
    ]) {
      await putSleep(
        'conflicting-stage',
        stage,
        at(3, '00:02'),
        at(3, '00:04'),
      );
      const eligible = eligibleHealthPatternPlans(await summarize());
      expect(eligible).toContain(ordinary);
      expect(eligible).not.toContain(plans[0]);
      expect(eligible).not.toContain(plans[1]);
      const selected = await reader(plans[0]!, scope, input);
      // One invalid night cannot be used even for a direct explicit request.
      expect(selected.status).toBe('non-comparable');
      await repository.delete('health_observation', 'conflicting-stage');
    }
  } finally {
    f.close();
  }
});
