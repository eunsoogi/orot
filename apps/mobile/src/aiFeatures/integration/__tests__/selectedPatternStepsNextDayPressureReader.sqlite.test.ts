import { createRecordRepository } from '@orot/storage';
import { healthPatternPlanFor } from '../../../healthEvidence/healthContext/healthPatternCatalog';
import { matchHealthPatternPairs } from '../../../healthEvidence/healthContext/healthPatternPairing';
import { createHealthContextReader } from '../../../healthEvidence/healthContext/reader';
import { readCommittedHealthPatternRecommendations } from '../../../healthEvidence/healthContext/healthPatternSummary';
import { eligibleHealthPatternPlans } from '../../../healthEvidence/healthContext/healthPatternEligibility';
import { installAgentMemorySchema } from '../../../storage/agentMemorySchema';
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
  `2035-01-${String(i).padStart(2, '0')}T${time}:00+09:00`;

test('Steps pair only with the next local civil day’s actual paired pressure point', async () => {
  const f = openFinalSaveSqlite(true);
  try {
    await prepareReportDatabase(f.database);
    // The app has its deletion marks before any read.
    await f.database.transaction(installAgentMemorySchema);
    await initializeMemoryOnlyTempStore(f.database);
    const repository = createRecordRepository(f.database);
    async function steps(
      day: number,
      id: string,
      from: string,
      to: string,
      amount: number,
    ) {
      const start = at(day, from),
        end = at(day, to);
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
          sourceRecordIds: [id],
          source: {
            system: 'healthkit',
            sourceIdentifier: 'pattern.step.sensor',
            productType: 'watch',
          },
        },
      });
    }
    async function pressure(
      day: number,
      component: 'systolic' | 'diastolic',
      time = '02:00',
    ) {
      const id = 'synthetic-bp-' + component + '-' + day;
      const ts = at(day, time);
      await repository.put('health_observation', {
        ...reportObservation,
        id,
        concept: 'blood pressure ' + component,
        effectiveAt: ts,
        recordedAt: ts,
        ingestedAt: ts,
        value: {
          kind: 'quantity',
          amount: (component === 'systolic' ? 110 : 70) + day,
          unit: 'mmHg',
        },
        provenance: {
          ...reportObservation.provenance,
          origin: 'imported',
          sourceRecordIds: [id],
          source: {
            system: 'healthkit',
            sourceIdentifier: 'pattern.bp.sensor',
            productType: 'monitor',
          },
        },
      });
    }
    for (let date = 2; date <= 7; date++) {
      await steps(
        date,
        'synthetic-steps-' + date,
        '19:00',
        '20:00',
        date === 2 ? 0 : date * 500,
      );
      await pressure(date + 1, 'systolic');
      await pressure(date + 1, 'diastolic');
    }
    await steps(2, 'confirmed-zero', '22:00', '23:00', 0);
    // Extra Steps must not be paired with a split-instant pressure or used as a zero.
    await steps(9, 'unpaired-steps', '20:00', '21:00', 100);
    await pressure(10, 'systolic');
    await pressure(10, 'diastolic', '02:01');
    const window = {
      fromInclusive: at(1, '00:00'),
      toExclusive: at(12, '00:00'),
      timeZone: 'Asia/Seoul',
    };
    const scope = { window };
    const plans = (['systolic-pressure', 'diastolic-pressure'] as const).map(
      metric =>
        healthPatternPlanFor(
          'steps',
          metric,
          'following_civil_day',
          'lower_vs_upper_observed',
        )!,
    );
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
        throw Error(
          'Missing actual selected Steps and paired BP: ' + result.status,
        );
      original ??= result;
      expect(result.exposure.observations).toHaveLength(6);
      expect(result.outcome.observations).toHaveLength(6);
      expect(result.exposure.observations[0]).toMatchObject({
        value: 0,
        count: 2,
      });
      expect(result.outcome.observations[0]).toMatchObject({
        from: at(3, '02:00'),
        count: 1,
      });
      // These two instants lie on the same UTC date but distinct local days.
      expect(
        new Date(result.exposure.observations[0]!.from)
          .toISOString()
          .slice(0, 10),
      ).toBe(
        new Date(result.outcome.observations[0]!.from)
          .toISOString()
          .slice(0, 10),
      );
      const paired = matchHealthPatternPairs(
        plan,
        result.exposure,
        result.outcome,
      );
      if (paired.status !== 'paired') throw Error('Missing compared sources.');
      expect(
        paired.pairs.map(pair => [pair.exposureDate, pair.outcomeDate]),
      ).toEqual(
        [2, 3, 4, 5, 6, 7].map(day => [
          at(day, '00:00').slice(0, 10),
          at(day + 1, '00:00').slice(0, 10),
        ]),
      );
      expect(
        summary.status === 'ready' &&
          summary.availability.find(x => x.planId === plan.id)
            ?.selectedReferenceCount,
      ).toBe(12);
      const detail = await result.registry.readSource(
        result.outcome.observations[0]!.references[0]!,
        signal,
      );
      if (
        detail.status !== 'available' ||
        detail.document.sourceKind !== 'personal_record'
      )
        throw Error('Missing authorized paired pressure source.');
      expect(detail.document.records.map(row => row.record.id)).toEqual([
        'synthetic-bp-' +
          (plan.outcome === 'systolic-pressure' ? 'systolic' : 'diastolic') +
          '-3',
      ]);
    }
    await pressure(3, 'diastolic', '02:01');
    if (original?.status !== 'ready')
      throw Error('Missing exact retained owner witness.');
    expect(await original.reproveScope(signal)).toBe(false);
    await expect(read(plans[0]!, scope, issued)).resolves.toEqual({
      status: 'non-comparable',
    });
    live = false;
    await expect(read(plans[0]!, scope, issued)).resolves.toEqual({
      status: 'denied',
    });
  } finally {
    f.close();
  }
});
