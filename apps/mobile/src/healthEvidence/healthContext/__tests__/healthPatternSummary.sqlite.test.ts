import { createRecordRepository, runMigrations } from '@orot/storage';
import type { SqlExecutor } from '@orot/storage';
import { supportsSelectedHealthPatternPlan } from '../../../aiFeatures/integration/selectedPatternQuantityReader';
import { healthObservation } from '../../../../../../packages/storage/__tests__/localQueryTestSupport';
import { createHealthEvidenceTestDatabase } from '../../testSupport/localEvidenceTestSupport';
import { healthPatternPlanFor } from '../healthPatternCatalog';
import { eligibleHealthPatternPlans } from '../healthPatternEligibility';
import {
  confirmHealthPatternRecommendationGeneration,
  readCommittedHealthPatternRecommendations,
} from '../healthPatternSummary';
import {
  expectPointWeekparts,
  nonWeekpartPlans,
} from '../testSupport/healthPatternSummaryEligibilityAssertions';
import { createHealthContextReader } from '../reader';
test('admits cold and warm exact aggregates share eligibility without detailed or unrelated reads', async () => {
  const { database, close } = createHealthEvidenceTestDatabase();
  try {
    await runMigrations(database);
    const records = createRecordRepository(database);
    const concepts = [
      ['body_mass', 'kg'],
      ['blood pressure systolic', 'mmHg'],
      ['blood pressure diastolic', 'mmHg'],
    ] as const;
    const make = (index: number, day: number) => {
      const [concept, unit] = concepts[index]!;
      const at = `2026-10-${String(day).padStart(2, '0')}T11:00:00Z`;
      const row = healthObservation(`point-${index}-${day}`, concept, at);
      return {
        ...row,
        ingestedAt: at,
        provenance: {
          ...row.provenance,
          source: {
            ...row.provenance.source!,
            sourceIdentifier: index === 0 ? 'test.scale' : 'test.cuff',
            productType: 'Synthetic device',
          },
        },
        value: {
          kind: 'quantity' as const,
          unit,
          amount: 60 + index * 10 + day,
        },
      };
    };
    for (let day = 1; day <= 8; day++)
      for (let index = 0; index < 3; index++)
        await records.put('health_observation', make(index, day));
    const queries: string[] = [];
    const traced =
      (executor: SqlExecutor): SqlExecutor['execute'] =>
      (sql, parameters) => {
        queries.push(sql);
        return executor.execute(sql, parameters);
      };
    const reader = createHealthContextReader({
      transaction: work =>
        database.transaction(tx => work({ ...tx, execute: traced(tx) })),
      execute: traced(database),
    });
    const window = {
      fromInclusive: '2026-10-01T00:00:00Z',
      toExclusive: '2026-10-09T00:00:00Z',
      timeZone: 'UTC',
    };
    let owner = true;
    let protectedData = true;
    const input = {
      window,
      current: () => owner,
      protectedDataAvailable: async () => protectedData,
      canSelectAdditionalPlan: supportsSelectedHealthPatternPlan,
      signal: new AbortController().signal,
    };
    const read = () => readCommittedHealthPatternRecommendations(reader, input);
    protectedData = false;
    expect(await read()).toEqual({ status: 'unavailable' });
    expect(queries).toHaveLength(0);
    protectedData = true;
    const cold = await read();
    expectPointWeekparts(cold, 4);
    const novel = healthPatternPlanFor(
      'systolic-pressure',
      'body-mass',
      'same_civil_day',
      'lower_vs_upper_observed',
    );
    expect(eligibleHealthPatternPlans(cold, [novel!])).toEqual(
      expect.arrayContaining([novel]),
    );
    expect(
      queries.filter(sql => sql.includes('observations AS MATERIALIZED')),
    ).toHaveLength(1);
    expect(
      queries.find(sql => sql.includes('observations AS MATERIALIZED')),
    ).toContain('blood_pressure_diastolic');
    expect(await confirmHealthPatternRecommendationGeneration(cold)).toBe(true);
    expect(
      await confirmHealthPatternRecommendationGeneration({ ...cold }),
    ).toBe(false);
    await reader(window, ['measurements']);
    queries.length = 0;
    const result = await read();
    expect(
      nonWeekpartPlans(result)
        .filter(plan => plan.alignment === 'same_civil_day')
        .map(plan => plan.outcome),
    ).toEqual(['diastolic-pressure', 'systolic-pressure']);
    expect(
      queries.some(sql => sql.includes('observations AS MATERIALIZED')),
    ).toBe(false);
    expect(queries.filter(sql => sql.includes('sequenced AS'))).toHaveLength(1);
    const short = await readCommittedHealthPatternRecommendations(reader, {
      ...input,
      window: { ...window, toExclusive: '2026-10-07T00:00:00Z' },
    });
    expectPointWeekparts(short, 0);
    owner = false;
    expect(await read()).toEqual({ status: 'cancelled' });
    owner = true;
    await records.put('health_observation', make(0, 9));
    expect(await confirmHealthPatternRecommendationGeneration(cold)).toBe(
      false,
    );
    expect(nonWeekpartPlans(await read())).toHaveLength(4);
    for (let day = 1; day <= 8; day++) {
      const row = make(1, day);
      await records.put('health_observation', {
        ...row,
        value: { ...row.value, amount: 110 },
      });
    }
    const tied = await read();
    expectPointWeekparts(tied, 4);
    expect(eligibleHealthPatternPlans(tied, [novel!])).not.toContain(novel);
    const stepAt = (day: number, time: string) =>
      `2026-10-${String(day).padStart(2, '0')}T${time}:00Z`;
    const step = (
      day: number,
      id: string,
      count: number,
      from = '08:00',
      to = '09:00',
    ) => {
      const at = stepAt(day, from);
      const row = healthObservation(
        id,
        'step_count',
        at,
        'healthkit',
        'imported',
        stepAt(day, to),
      );
      return {
        ...row,
        ingestedAt: stepAt(day, '23:00'),
        provenance: {
          ...row.provenance,
          source: {
            ...row.provenance.source!,
            sourceIdentifier: 'test.steps',
            productType: 'Synthetic device',
          },
        },
        value: { kind: 'quantity' as const, unit: 'count', amount: count },
      };
    };
    for (let day = 1; day <= 8; day++)
      await records.put(
        'health_observation',
        step(day, `steps-${day}`, (day - 1) * 1000),
      );
    const stepsPlan = healthPatternPlanFor(
      'steps',
      'body-mass',
      'same_civil_day',
      'lower_vs_upper_observed',
    );
    expect(eligibleHealthPatternPlans(await read())).toContain(stepsPlan);
    for (let day = 1; day <= 6; day++) {
      const hour = day < 4 ? '21:00' : '23:00';
      const at = stepAt(day, hour);
      const wake = stepAt(day + 1, day < 4 ? '05:00' : '06:30');
      const row = healthObservation(
        `sleep-${day}`,
        'HKCategoryTypeIdentifierSleepAnalysis',
        at,
        'healthkit',
        'imported',
        wake,
      );
      await records.put('health_observation', {
        ...row,
        ingestedAt: wake,
        provenance: {
          ...row.provenance,
          source: {
            ...row.provenance.source!,
            sourceIdentifier: 'test.sleep',
            productType: 'Fake Watch',
          },
        },
      });
    }
    const withSleep = eligibleHealthPatternPlans(await read());
    for (const exposure of ['asleep-duration', 'bedtime-clock', 'wake-clock']) {
      const plan = healthPatternPlanFor(
        exposure,
        'steps',
        'following_civil_day',
        exposure === 'asleep-duration'
          ? 'lower_vs_upper_observed'
          : 'earlier_vs_later_observed',
      );
      expect(withSleep).toContain(plan);
    }
    const competing = healthObservation(
      'different-sleep-sensor',
      'HKCategoryTypeIdentifierSleepAnalysis',
      stepAt(1, '21:00'),
      'healthkit',
      'imported',
      stepAt(2, '05:00'),
    );
    await records.put('health_observation', {
      ...competing,
      ingestedAt: stepAt(2, '05:00'),
      provenance: {
        ...competing.provenance,
        source: {
          ...competing.provenance.source!,
          sourceIdentifier: 'test.other-sleep',
        },
      },
    });
    expect(
      nonWeekpartPlans(await read()).some(plan => plan.outcome === 'steps'),
    ).toBe(false);
    await records.put(
      'health_observation',
      step(3, 'overlapping-steps', 1000, '08:30', '09:30'),
    );
    expect(eligibleHealthPatternPlans(await read())).not.toContain(stepsPlan);
  } finally {
    close();
  }
});
