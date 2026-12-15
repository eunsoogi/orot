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

test('all three next-day Steps comparisons share exact sleep and grouped packet lineage', async () => {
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
    for (let night = 2; night <= 7; night++) {
      const start = at(night, `22:${String(night * 4).padStart(2, '0')}`);
      const end = at(night + 1, `0${night}:00`);
      await repository.put('health_observation', {
        ...reportObservation,
        id: 'night-' + night,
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
          sourceRecordIds: ['night-' + night],
        },
      });
      await putSteps(
        night + 1,
        'steps-' + night,
        night === 2 ? 0 : night * 800,
        '08:00',
        '09:00',
      );
    }
    await putSteps(3, 'confirmed-zero', 0, '10:00', '11:00');
    await putSteps(9, 'unpaired-day', 901, '08:00', '09:00');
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
        metric,
        'steps',
        'following_civil_day',
        metric === 'asleep-duration'
          ? 'lower_vs_upper_observed'
          : 'earlier_vs_later_observed',
      )!,
    );
    let current = true;
    const signal = new AbortController().signal;
    const read = createSelectedPatternQuantityReader(f.database, {
      isCurrent: () => current,
      protectedDataAvailable: async () => current,
    });
    const issued = { signal, isCurrent: () => current };
    const sql: string[] = [];
    f.hooks.afterStatement = x => {
      sql.push(x);
    };
    const summary = await readCommittedHealthPatternRecommendations(
      createHealthContextReader(f.database),
      {
        window,
        signal,
        current: issued.isCurrent,
        protectedDataAvailable: async () => current,
        canSelectAdditionalPlan: supportsSelectedHealthPatternPlan,
      },
    );
    expect(eligibleHealthPatternPlans(summary)).toEqual(
      expect.arrayContaining(plans),
    );
    expect(sql.join('\n')).not.toMatch(/r\.id AS packet_id|r\.id AS member_id/);
    let first: Awaited<ReturnType<typeof read>> | undefined;
    for (const plan of plans) {
      const result = await read(plan, scope, issued);
      if (result.status !== 'ready')
        throw Error('Missing actual selected next-day Steps: ' + result.status);
      first ??= result;
      expect(result.exposure.observations).toHaveLength(6);
      expect(result.outcome.observations).toHaveLength(6);
      expect(result.outcome.observations[0]).toMatchObject({
        value: 0,
        count: 2,
      });
      expect(result.outcome.observations[0]!.references).toHaveLength(1);
      const compared = compareHealthPattern(
        plan,
        result.exposure,
        result.outcome,
      );
      expect(compared.status).toBe('difference');
      if (compared.status !== 'difference')
        throw Error('Missing observed comparison');
      const refs = new Set(
        [...compared.lower.pairs, ...compared.upper.pairs].flatMap(x =>
          [...x.exposureReferences, ...x.outcomeReferences].map(
            r => r.evidenceId,
          ),
        ),
      );
      expect(
        summary.status === 'ready' &&
          summary.availability.find(a => a.planId === plan.id)
            ?.selectedReferenceCount,
      ).toBe(refs.size);
      expect(refs.size).toBe(12);
      const detail = await result.registry.readSource(
        result.outcome.observations[0]!.references[0]!,
        signal,
      );
      if (
        detail.status !== 'available' ||
        detail.document.sourceKind !== 'personal_record'
      )
        throw Error('Missing grouped Steps sources');
      expect(
        detail.document.records.map(item => item.record.id).sort(),
      ).toEqual(['confirmed-zero', 'steps-2']);
    }
    await putSteps(5, 'overlapping-packet', 29, '08:30', '09:30');
    if (first?.status !== 'ready')
      throw Error('Missing current-source witness');
    expect(await first.reproveScope(signal)).toBe(false);
    await expect(read(plans[0]!, scope, issued)).resolves.toEqual({
      status: 'non-comparable',
    });
    current = false;
    await expect(read(plans[0]!, scope, issued)).resolves.toEqual({
      status: 'denied',
    });
  } finally {
    f.close();
  }
});
