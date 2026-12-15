import { createRecordRepository } from '@orot/storage';
import { createHealthContextReader } from '../../../healthEvidence/healthContext/reader';
import { healthPatternPlanFor } from '../../../healthEvidence/healthContext/healthPatternCatalog';
import { matchHealthPatternPairs } from '../../../healthEvidence/healthContext/healthPatternPairing';
import { compareHealthPattern } from '../../../healthEvidence/healthContext/healthPatternComparison';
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

const at = (d: number, time: string) =>
  `2035-01-${String(d).padStart(2, '0')}T${time}:00Z`;
const hh = (i: number) => String(i).padStart(2, '0');

test('first workout start and final workout end compare only with a strictly later complete sleep episode in its timezone', async () => {
  const f = openFinalSaveSqlite(true);
  try {
    await prepareReportDatabase(f.database);
    await initializeMemoryOnlyTempStore(f.database);
    const repository = createRecordRepository(f.database);
    const source = {
      system: 'healthkit',
      sourceIdentifier: 'example.watch',
      productType: 'watch',
    };
    async function workout(id: string, start: string, end: string) {
      return repository.put('health_observation', {
        ...reportObservation,
        id,
        concept: 'workout_duration',
        effectiveAt: start,
        recordedAt: start,
        endedAt: end,
        ingestedAt: end,
        provenance: { origin: 'imported', source, sourceRecordIds: [id] },
        workout: { activityName: 'running', activityType: 37 },
        value: { kind: 'quantity', unit: 'min', amount: 15 },
      });
    }
    for (let day = 2; day <= 8; day++) {
      const onset = at(day, `13:${hh(day)}`);
      const wake = at(day + 1, `0${day - 2}:00`);
      const id = 'night-' + day;
      await repository.put('health_observation', {
        ...reportObservation,
        id,
        concept: 'HKCategoryTypeIdentifierSleepAnalysis',
        observationKind: 'other',
        effectiveAt: onset,
        recordedAt: onset,
        endedAt: wake,
        ingestedAt: wake,
        value: { kind: 'text', text: '3' },
        provenance: { origin: 'imported', source, sourceRecordIds: [id] },
      });
      const start = at(day, `0${day}:00`);
      await workout(
        'day-' + day,
        start,
        day === 8 ? onset : at(day, `0${day}:30`),
      );
    }
    await workout('second-day-two', at(2, '11:00'), at(2, '11:30'));
    const window = {
      fromInclusive: '2035-01-01T15:00:00Z',
      toExclusive: '2035-01-11T15:00:00Z',
      timeZone: 'Asia/Seoul',
    };
    const scope = { window };
    const signal = new AbortController().signal;
    let current = true;
    const owner = {
      isCurrent: () => current,
      protectedDataAvailable: async () => current,
    };
    const read = createSelectedPatternQuantityReader(f.database, owner);
    const plans = (
      ['workout-start-clock', 'workout-end-clock'] as const
    ).flatMap(clock =>
      (['asleep-duration', 'bedtime-clock', 'wake-clock'] as const).map(
        outcome =>
          healthPatternPlanFor(
            clock,
            outcome,
            'same_night',
            'earlier_vs_later_observed',
          )!,
      ),
    );
    const asks = { signal, isCurrent: () => current };
    const traces: string[] = [];
    f.hooks.afterStatement = sql => {
      traces.push(sql);
    };
    const summary = await readCommittedHealthPatternRecommendations(
      createHealthContextReader(f.database),
      {
        window,
        signal,
        current: owner.isCurrent,
        protectedDataAvailable: owner.protectedDataAvailable,
        canSelectAdditionalPlan: supportsSelectedHealthPatternPlan,
      },
    );
    expect(eligibleHealthPatternPlans(summary)).toEqual(
      expect.arrayContaining(plans),
    );
    expect(traces.join('\n')).not.toContain('r.id AS member_id');
    let first: Awaited<ReturnType<typeof read>> | undefined;
    for (const plan of plans) {
      const result = await read(plan, scope, asks);
      if (result.status !== 'ready')
        throw Error('Missing selected clock/episode evidence');
      first ??= result;
      const pair = matchHealthPatternPairs(
        plan,
        result.exposure,
        result.outcome,
      );
      if (pair.status !== 'paired') throw Error('Missing civil-clock pairs');
      expect(pair.pairs).toHaveLength(6);
      expect(pair.pairs[0]?.exposure).toBe(
        plan.exposure === 'workout-start-clock' ? 660 : 1230,
      );
      expect(pair.pairs[0]?.exposureReferences).toHaveLength(2);
      const refs = pair.pairs.flatMap(p =>
        p.exposureReferences.map(r => result.registry.resolve(r)?.evidenceId),
      );
      expect(refs).toContain('day-2');
      expect(refs).toContain('second-day-two');
      expect(refs).not.toContain('day-8');
      const comparison = compareHealthPattern(
        plan,
        result.exposure,
        result.outcome,
      );
      if (
        comparison.status !== 'difference' &&
        comparison.status !== 'no_meaningful_difference'
      )
        throw Error('Missing exact same-night rule');
      const sources = new Set(
        [...comparison.lower.pairs, ...comparison.upper.pairs].flatMap(p =>
          [...p.exposureReferences, ...p.outcomeReferences].map(
            r => r.evidenceId,
          ),
        ),
      );
      expect(sources.size).toBe(13);
      expect(
        summary.status === 'ready' &&
          summary.availability.find(a => a.planId === plan.id)
            ?.selectedReferenceCount,
      ).toBe(13);
    }
    // A new last session ending exactly with the start of sleep retires the old
    // read generation and removes the whole day; an earlier session cannot rescue it.
    await workout('coincident-last', at(2, '12:30'), at(2, '13:02'));
    if (first?.status !== 'ready') throw Error('Missing source proof');
    expect(await first.reproveScope(signal)).toBe(false);
    await expect(read(plans[0]!, scope, asks)).resolves.toEqual({
      status: 'non-comparable',
    });
    current = false;
    await expect(read(plans[0]!, scope, asks)).resolves.toEqual({
      status: 'denied',
    });
  } finally {
    f.close();
  }
});
