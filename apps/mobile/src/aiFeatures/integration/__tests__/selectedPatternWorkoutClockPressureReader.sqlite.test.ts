import { createRecordRepository } from '@orot/storage';
import { healthPatternPlanFor } from '../../../healthEvidence/healthContext/healthPatternCatalog';
import { matchHealthPatternPairs } from '../../../healthEvidence/healthContext/healthPatternPairing';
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

const at = (day: number, clock: string) =>
  `2035-01-${String(day).padStart(2, '0')}T${clock}:00+09:00`;
const hh = (hour: number) => String(hour).padStart(2, '0');

test('first and last workout clocks each group exact next-day paired pressure by observed local times', async () => {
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
    async function workout(id: string, from: string, to: string) {
      await repository.put('health_observation', {
        ...reportObservation,
        id,
        concept: 'workout_duration',
        effectiveAt: from,
        recordedAt: from,
        endedAt: to,
        ingestedAt: to,
        value: { kind: 'quantity', unit: 'min', amount: 10 },
        workout: { activityName: 'running', activityType: 37 },
        provenance: provenance('synthetic.watch', id),
      });
    }
    async function pressure(day: number, component: 'systolic' | 'diastolic') {
      const id = 'test-cuff-' + component + '-' + day;
      const ts = at(day, '02:00');
      await repository.put('health_observation', {
        ...reportObservation,
        id,
        concept: 'blood pressure ' + component,
        effectiveAt: ts,
        recordedAt: ts,
        ingestedAt: ts,
        value: {
          kind: 'quantity',
          unit: 'mmHg',
          amount: (component === 'systolic' ? 110 : 60) + day,
        },
        provenance: provenance('synthetic.cuff', id),
      });
    }
    for (let date = 2; date <= 7; date++) {
      await workout(
        'test-first-' + date,
        at(date, hh(4 + date) + ':00'),
        at(date, hh(4 + date) + ':30'),
      );
      await workout(
        'test-last-' + date,
        at(date, hh(22 - date) + ':00'),
        at(date, hh(22 - date) + ':30'),
      );
      await pressure(date + 1, 'systolic');
      await pressure(date + 1, 'diastolic');
    }
    // A session straddling midnight never constitutes a complete clock day.
    await workout('test-crosses-boundary', at(9, '23:30'), at(10, '00:30'));
    await pressure(10, 'systolic');
    await pressure(10, 'diastolic');
    const window = {
      fromInclusive: at(1, '00:00'),
      toExclusive: at(12, '00:00'),
      timeZone: 'Asia/Seoul',
    };
    const scope = { window };
    const plans = (
      ['workout-start-clock', 'workout-end-clock'] as const
    ).flatMap(metric =>
      (['systolic-pressure', 'diastolic-pressure'] as const).map(
        pressureMetric =>
          healthPatternPlanFor(
            metric,
            pressureMetric,
            'following_civil_day',
            'earlier_vs_later_observed',
          )!,
      ),
    );
    const sameDay = healthPatternPlanFor(
      'workout-start-clock',
      'systolic-pressure',
      'same_civil_day',
      'earlier_vs_later_observed',
    );
    if (sameDay) expect(supportsSelectedHealthPatternPlan(sameDay)).toBe(false);
    let live = true;
    const signal = new AbortController().signal;
    const issued = { signal, isCurrent: () => live };
    const read = createSelectedPatternQuantityReader(f.database, {
      isCurrent: () => live,
      protectedDataAvailable: async () => live,
    });
    const sql: string[] = [];
    f.hooks.afterStatement = statement => {
      sql.push(statement);
    };
    const summary = await readCommittedHealthPatternRecommendations(
      createHealthContextReader(f.database),
      {
        window,
        signal,
        current: issued.isCurrent,
        protectedDataAvailable: async () => live,
        canSelectAdditionalPlan: supportsSelectedHealthPatternPlan,
      },
    );
    expect(eligibleHealthPatternPlans(summary)).toEqual(
      expect.arrayContaining(plans),
    );
    expect(sql.join('\n')).not.toMatch(
      /r\.id AS packet_id|r\.id AS member_id/u,
    );
    let original: Awaited<ReturnType<typeof read>> | undefined;
    for (const plan of plans) {
      const result = await read(plan, scope, issued);
      if (result.status !== 'ready')
        throw Error('Missing selected clock cohort: ' + result.status);
      original ??= result;
      expect(result.exposure.unit).toBe('local-minute');
      expect(result.outcome.unit).toBe('mmHg');
      const paired = matchHealthPatternPairs(
        plan,
        result.exposure,
        result.outcome,
      );
      if (paired.status !== 'paired') throw Error('Missing local civil pairs.');
      const days = [2, 3, 4, 5, 6, 7];
      expect(
        paired.pairs.map(pair => [pair.exposureDate, pair.outcomeDate]),
      ).toEqual(
        days.map(day => [
          at(day, '00:00').slice(0, 10),
          at(day + 1, '00:00').slice(0, 10),
        ]),
      );
      expect(paired.pairs.map(pair => pair.exposure)).toEqual(
        days.map(day =>
          plan.exposure === 'workout-start-clock'
            ? (4 + day) * 60
            : (22 - day) * 60 + 30,
        ),
      );
      expect(
        result.exposure.observations.every(
          point => point.references.length === 2,
        ),
      ).toBe(true);
      expect(
        result.outcome.observations.every(
          point => point.references.length === 1,
        ),
      ).toBe(true);
      const first = result.outcome.observations[0]!.references[0]!;
      expect(result.registry.resolve(first)?.evidenceId).toBe(
        'test-cuff-' +
          (plan.outcome === 'systolic-pressure' ? 'systolic' : 'diastolic') +
          '-3',
      );
      expect(
        summary.status === 'ready' &&
          summary.availability.find(x => x.planId === plan.id)
            ?.selectedReferenceCount,
      ).toBe(18);
    }
    await repository.delete('health_observation', 'test-cuff-diastolic-3');
    if (original?.status !== 'ready')
      throw Error('Missing protected owner proof');
    expect(await original.reproveScope(signal)).toBe(false);
    await expect(read(plans[0]!, scope, issued)).resolves.toEqual({
      status: 'non-comparable',
    });
    await pressure(3, 'diastolic');
    // 11 genuine sessions + one chosen BP reference on each of six days:
    // 72 references. A known over-cap cohort is not partially recommended.
    for (let date = 2; date <= 7; date++) {
      for (let slot = 0; slot < 9; slot++) {
        const start = 11 * 60 + 30 + 15 * slot;
        const clock = (minute: number) =>
          hh(Math.floor(minute / 60)) + ':' + hh(minute % 60);
        await workout(
          'test-cap-' + date + '-' + slot,
          at(date, clock(start)),
          at(date, clock(start + 12)),
        );
      }
    }
    const capped = await readCommittedHealthPatternRecommendations(
      createHealthContextReader(f.database),
      {
        window,
        signal,
        current: issued.isCurrent,
        protectedDataAvailable: async () => live,
        canSelectAdditionalPlan: supportsSelectedHealthPatternPlan,
      },
    );
    if (capped.status !== 'ready')
      throw Error('Expected valid over-cap aggregate.');
    const overCap = await read(plans[0]!, scope, issued);
    if (overCap.status !== 'ready')
      throw Error('Expected actual scoped contributors.');
    const references = [
      ...overCap.exposure.observations,
      ...overCap.outcome.observations,
    ].flatMap(point => point.references);
    expect(references).toHaveLength(72);
    expect(
      plans.some(plan => eligibleHealthPatternPlans(capped).includes(plan)),
    ).toBe(false);
    live = false;
    await expect(read(plans[0]!, scope, issued)).resolves.toEqual({
      status: 'denied',
    });
  } finally {
    f.close();
  }
});
