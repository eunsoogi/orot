import { createRecordRepository } from '@orot/storage';
import { healthPatternPlanFor } from '../../../healthEvidence/healthContext/healthPatternCatalog';
import { matchHealthPatternPairs } from '../../../healthEvidence/healthContext/healthPatternPairing';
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

test('only complete bedtime-day Steps packets ending strictly before onset qualify each supported night metric', async () => {
  const f = openFinalSaveSqlite(true);
  try {
    await prepareReportDatabase(f.database);
    await initializeMemoryOnlyTempStore(f.database);
    const repository = createRecordRepository(f.database);
    async function packet(
      day: number,
      id: string,
      amount: number,
      from: string,
      to: string,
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
          source: {
            system: 'healthkit',
            sourceIdentifier: 'steps.sensor',
            productType: 'phone',
          },
          sourceRecordIds: [id],
        },
      });
    }
    for (let night = 2; night <= 9; night++) {
      const start = at(night, '22:' + String(night * 5).padStart(2, '0'));
      const end = at(night + 1, night < 8 ? '0' + night + ':00' : '08:00');
      await repository.put('health_observation', {
        ...reportObservation,
        id: 'synthetic-sleep-' + night,
        concept: 'HKCategoryTypeIdentifierSleepAnalysis',
        observationKind: 'other',
        effectiveAt: start,
        recordedAt: start,
        endedAt: end,
        ingestedAt: end,
        value: { kind: 'text', text: '3' },
        provenance: {
          ...reportObservation.provenance,
          origin: 'imported',
          source: {
            system: 'healthkit',
            sourceIdentifier: 'sleep.sensor',
            productType: 'watch',
          },
          sourceRecordIds: ['synthetic-sleep-' + night],
        },
      });
      await packet(
        night,
        'synthetic-step-' + night,
        night === 2 ? 0 : night * 500,
        '08:00',
        '09:00',
      );
    }
    await packet(2, 'synthetic-zero', 0, '19:00', '20:00');
    // Earlier packets cannot rescue an equal-at-onset or later packet end.
    await packet(8, 'synthetic-equal-at-onset', 200, '22:10', '22:40');
    await packet(9, 'synthetic-later-end', 200, '22:10', '22:55');
    const window = {
      fromInclusive: at(1, '00:00'),
      toExclusive: at(12, '00:00'),
      timeZone: 'UTC',
    };
    const scope = { window };
    const plans = (
      ['asleep-duration', 'bedtime-clock', 'wake-clock'] as const
    ).map(metric =>
      healthPatternPlanFor(
        'steps',
        metric,
        'same_night',
        'lower_vs_upper_observed',
      )!,
    );
    let live = true;
    const signal = new AbortController().signal;
    const issued = { signal, isCurrent: () => live };
    const selected = createSelectedPatternQuantityReader(f.database, {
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
    let admitted: Awaited<ReturnType<typeof selected>> | undefined;
    for (const plan of plans) {
      const result = await selected(plan, scope, issued);
      if (result.status !== 'ready')
        throw Error('Missing selected same-night result: ' + result.status);
      admitted ??= result;
      expect(result.exposure.observations).toHaveLength(6);
      expect(result.outcome.observations).toHaveLength(6);
      expect(result.exposure.observations[0]).toMatchObject({
        value: 0,
        count: 2,
        from: at(2, '08:00'),
        through: at(2, '20:00'),
      });
      const paired = matchHealthPatternPairs(
        plan,
        result.exposure,
        result.outcome,
      );
      if (paired.status !== 'paired')
        throw Error('Expected confirmed same-night pairs.');
      expect(paired.pairs.map(pair => pair.exposureDate)).toEqual(
        [2, 3, 4, 5, 6, 7].map(day => at(day, '00:00').slice(0, 10)),
      );
      const citation = result.exposure.observations[0]!.references[0]!;
      const detail = await result.registry.readSource(citation, signal);
      if (
        detail.status !== 'available' ||
        detail.document.sourceKind !== 'personal_record'
      )
        throw Error('Expected grouped valid Steps.');
      expect(detail.document.records.map(x => x.record.id).sort()).toEqual([
        'synthetic-step-2',
        'synthetic-zero',
      ]);
      expect(
        summary.status === 'ready' &&
          summary.availability.find(x => x.planId === plan.id)
            ?.selectedReferenceCount,
      ).toBe(12);
    }
    // An equal new packet retires the previous receipt and leaves only five comparable nights.
    await packet(2, 'synthetic-new-equal-end', 10, '21:00', '22:10');
    if (admitted?.status !== 'ready')
      throw Error('Expected protected witness.');
    expect(await admitted.reproveScope(signal)).toBe(false);
    await expect(selected(plans[0]!, scope, issued)).resolves.toEqual({
      status: 'non-comparable',
    });
    live = false;
    await expect(selected(plans[0]!, scope, issued)).resolves.toEqual({
      status: 'denied',
    });
  } finally {
    f.close();
  }
});
