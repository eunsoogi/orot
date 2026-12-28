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

test('Steps compare with next local day’s exact singleton body-mass point, not an averaged day', async () => {
  const f = openFinalSaveSqlite(true);
  try {
    await prepareReportDatabase(f.database);
    // The app has its deletion marks before any read.
    await f.database.transaction(installAgentMemorySchema);
    await initializeMemoryOnlyTempStore(f.database);
    const repository = createRecordRepository(f.database);
    async function step(
      day: number,
      id: string,
      amount: number,
      begin: string,
      end: string,
    ) {
      const from = at(day, begin),
        through = at(day, end);
      await repository.put('health_observation', {
        ...reportObservation,
        id,
        concept: 'step_count',
        effectiveAt: from,
        recordedAt: from,
        endedAt: through,
        ingestedAt: through,
        value: { kind: 'quantity', amount, unit: 'count' },
        provenance: {
          ...reportObservation.provenance,
          origin: 'imported',
          sourceRecordIds: [id],
          source: {
            system: 'healthkit',
            sourceIdentifier: 'test.steps',
            productType: 'watch',
          },
        },
      });
    }
    async function mass(
      day: number,
      id: string,
      amount: number,
      time = '02:00',
    ) {
      const ts = at(day, time);
      await repository.put('health_observation', {
        ...reportObservation,
        id,
        concept: 'body_mass',
        effectiveAt: ts,
        recordedAt: ts,
        ingestedAt: ts,
        value: { kind: 'quantity', amount, unit: 'kg' },
        provenance: {
          ...reportObservation.provenance,
          origin: 'imported',
          sourceRecordIds: [id],
          source: {
            system: 'healthkit',
            sourceIdentifier: 'test.mass',
            productType: 'scale',
          },
        },
      });
    }
    for (let date = 2; date <= 7; date++) {
      await step(
        date,
        'test-steps-' + date,
        date === 2 ? 0 : date * 700,
        '18:00',
        '19:00',
      );
      await mass(date + 1, 'test-mass-' + date, 60 + date);
    }
    await step(2, 'recorded-zero', 0, '20:00', '21:00');
    // Both distinct readings belong to one date; neither a latest sample nor
    // the average is an admissible singleton for that date.
    await step(9, 'test-duplicate-mass-steps', 800, '18:00', '19:00');
    await mass(10, 'duplicate-mass-a', 70);
    await mass(10, 'duplicate-mass-b', 73, '04:00');
    const window = {
      fromInclusive: at(1, '00:00'),
      toExclusive: at(12, '00:00'),
      timeZone: 'Asia/Seoul',
    };
    const scope = { window };
    const plan = healthPatternPlanFor(
      'steps',
      'body-mass',
      'following_civil_day',
      'lower_vs_upper_observed',
    )!;
    const sameDay = healthPatternPlanFor(
      'steps',
      'body-mass',
      'same_civil_day',
      'lower_vs_upper_observed',
    )!;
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
    expect(plan).toBeDefined();
    expect(eligibleHealthPatternPlans(summary)).toContain(plan);
    expect(eligibleHealthPatternPlans(summary)).not.toContain(sameDay);
    expect(sql.join('\n')).not.toMatch(
      /r\.id AS packet_id|r\.id AS member_id/u,
    );
    const result = await read(plan, scope, issued);
    if (result.status !== 'ready')
      throw Error('Missing authorized next-day mass: ' + result.status);
    expect(result.exposure.observations).toHaveLength(6);
    expect(result.outcome.observations).toHaveLength(6);
    expect(result.exposure.observations[0]).toMatchObject({
      value: 0,
      count: 2,
    });
    expect(result.outcome.observations[0]).toMatchObject({
      value: 62,
      from: at(3, '02:00'),
      count: 1,
    });
    const paired = matchHealthPatternPairs(
      plan,
      result.exposure,
      result.outcome,
    );
    if (paired.status !== 'paired')
      throw Error('Missing exact local-date pairs.');
    expect(
      paired.pairs.map(pair => [pair.exposureDate, pair.outcomeDate]),
    ).toEqual(
      [2, 3, 4, 5, 6, 7].map(day => [
        at(day, '00:00').slice(0, 10),
        at(day + 1, '00:00').slice(0, 10),
      ]),
    );
    const cited = await result.registry.readSource(
      result.outcome.observations[0]!.references[0]!,
      signal,
    );
    if (
      cited.status !== 'available' ||
      cited.document.sourceKind !== 'personal_record'
    )
      throw Error('Missing exact body-mass source.');
    expect(cited.document.records.map(row => row.record.id)).toEqual([
      'test-mass-2',
    ]);
    expect(
      summary.status === 'ready' &&
        summary.availability.find(x => x.planId === plan.id)
          ?.selectedReferenceCount,
    ).toBe(12);
    await mass(3, 'new-second-mass', 64, '04:00');
    expect(await result.reproveScope(signal)).toBe(false);
    await expect(read(plan, scope, issued)).resolves.toEqual({
      status: 'non-comparable',
    });
    live = false;
    await expect(read(plan, scope, issued)).resolves.toEqual({
      status: 'denied',
    });
  } finally {
    f.close();
  }
});
