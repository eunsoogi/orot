import { readHealthPatternStepMembership } from '../../../healthEvidence/healthContext/healthPatternStepAggregate';
import {
  stepsPressureAvailability,
  selectedStepsPressureMetric,
} from '../../../healthEvidence/healthContext/healthPatternStepsPressureCohort';
import { createSelectedPatternStepsPressureReader } from '../selectedPatternStepsPressureReader';
import { createRecordRepository } from '@orot/storage';
import { openFinalSaveSqlite } from '../../../storage/testSupport/finalSaveSqlite';
import { initializeMemoryOnlyTempStore } from '../../../storage/memoryOnlyTempStore';
import { healthPatternPlanFor } from '../../../healthEvidence/healthContext/healthPatternCatalog';
import { compareHealthPattern } from '../../../healthEvidence/healthContext/healthPatternComparison';
import { readHealthPatternSleepEpisodes } from '../../../healthEvidence/healthContext/healthPatternSleepAggregate';
import { sleepPressureAvailability } from '../../../healthEvidence/healthContext/healthPatternSleepPressureCohorts';
import { readHealthPatternMeasurementAggregates } from '../../../healthEvidence/healthContext/healthPatternMeasurementReader';
import { createHealthContextReader } from '../../../healthEvidence/healthContext/reader';
import { healthContextDays } from '../../../healthEvidence/healthContext/window';
import {
  canSelectPatternSleepPressure,
  createSelectedPatternSleepPressureReader,
} from '../selectedPatternSleepPressureReader';
import {
  prepareReportDatabase,
  reportObservation,
} from '../testSupport/dailyReportFailureStageFixtures';
const at = (day: number, time: string) =>
  `2035-01-${String(day).padStart(2, '0')}T${time}:00Z`;
test('protected actual sleep-to-pressure eligibility and selected citations agree', async () => {
  const f = openFinalSaveSqlite(true);
  try {
    await prepareReportDatabase(f.database);
    await initializeMemoryOnlyTempStore(f.database);
    const repo = createRecordRepository(f.database);
    const provenance = {
      ...reportObservation.provenance,
      origin: 'imported' as const,
      source: {
        system: 'healthkit',
        sourceIdentifier: 'synthetic.watch',
        productType: 'watch',
      },
    };
    for (let day = 2; day <= 9; day++) {
      const start = at(day, '22:' + String(day * 3).padStart(2, '0'));
      const end = at(day + 1, `0${day}:00`);
      await repo.put('health_observation', {
        ...reportObservation,
        id: 'sleep-' + day,
        concept: 'HKCategoryTypeIdentifierSleepAnalysis',
        observationKind: 'other',
        effectiveAt: start,
        recordedAt: start,
        endedAt: end,
        ingestedAt: end,
        value: { kind: 'text', text: '3' },
        provenance: { ...provenance, sourceRecordIds: ['sleep-' + day] },
      });
      for (const [part, from, to] of [
        ['a', '08:00', '09:00'],
        ['b', '10:00', '11:00'],
      ] as const) {
        const id = 'step-' + day + '-' + part;
        await repo.put('health_observation', {
          ...reportObservation,
          id,
          concept: 'step_count',
          effectiveAt: at(day + 1, from),
          recordedAt: at(day + 1, from),
          endedAt: at(day + 1, to),
          ingestedAt: at(day + 1, to),
          value: { kind: 'quantity', unit: 'count', amount: (day - 2) * 100 },
          provenance: { ...provenance, sourceRecordIds: [id] },
        });
      }
      const pressureAt = at(day + 1, '12:00');
      for (const [kind, name, value] of [
        ['high', 'blood pressure systolic', 104 + day * 7],
        ['low', 'blood pressure diastolic', 65 + day * 3],
      ] as const) {
        await repo.put('health_observation', {
          ...reportObservation,
          id: kind + '-' + day,
          concept: name,
          effectiveAt: pressureAt,
          recordedAt: pressureAt,
          ingestedAt: pressureAt,
          value: { kind: 'quantity', unit: 'mmHg', amount: value },
          provenance: { ...provenance, sourceRecordIds: ['pressure-' + day] },
        });
      }
    }
    const scope = {
      window: {
        fromInclusive: at(1, '00:00'),
        toExclusive: at(11, '00:00'),
        timeZone: 'UTC',
      },
    };
    const signal = new AbortController().signal;
    let active = true;
    const owner = {
      isCurrent: () => active,
      protectedDataAvailable: async () => active,
    };
    const aggregate = await readHealthPatternMeasurementAggregates(
      createHealthContextReader(f.database),
      scope.window,
      signal,
      owner.isCurrent,
    );
    let episodes: Awaited<ReturnType<typeof readHealthPatternSleepEpisodes>> =
      [];
    await f.database.transaction(async tx => {
      episodes = await readHealthPatternSleepEpisodes(
        tx,
        healthContextDays(scope.window),
        scope.window,
      );
    });
    const available = sleepPressureAvailability(
      episodes,
      aggregate!.summary.quantities,
      canSelectPatternSleepPressure,
    );
    expect(available).toHaveLength(6);
    let steps: Awaited<ReturnType<typeof readHealthPatternStepMembership>> =
      new Map();
    await f.database.transaction(async tx => {
      steps = await readHealthPatternStepMembership(
        tx,
        healthContextDays(scope.window),
        undefined,
      );
    });
    const stepChoices = stepsPressureAvailability(
      steps,
      aggregate!.summary.quantities,
      plan => selectedStepsPressureMetric(plan) !== undefined,
    );
    expect(stepChoices).toHaveLength(2);
    const stepRead = createSelectedPatternStepsPressureReader(
      f.database,
      owner,
    );
    for (const metric of ['systolic-pressure', 'diastolic-pressure'] as const) {
      const plan = healthPatternPlanFor(
        'steps',
        metric,
        'same_civil_day',
        'lower_vs_upper_observed',
      )!;
      expect(
        stepChoices.find(row => row.planId === plan.id)?.selectedReferenceCount,
      ).toBe(16);
      const result = await stepRead(plan, scope, {
        signal,
        isCurrent: owner.isCurrent,
      });
      if (result.status !== 'ready') throw Error('Steps: ' + result.status);
      const compared = compareHealthPattern(
        plan,
        result.exposure,
        result.outcome,
      );
      if (
        compared.status !== 'difference' &&
        compared.status !== 'no_meaningful_difference'
      )
        throw Error(compared.status);
      expect(
        [...compared.lower.pairs, ...compared.upper.pairs].flatMap(pair => [
          ...pair.exposureReferences,
          ...pair.outcomeReferences,
        ]),
      ).toHaveLength(16);
      const first = result.exposure.observations[0]!;
      expect(first.value).toBe(0);
      expect(
        await result.registry.readSource(first.references[0]!, signal),
      ).toMatchObject({
        status: 'available',
        document: {
          records: [
            { record: { id: 'step-2-a' } },
            { record: { id: 'step-2-b' } },
          ],
        },
      });
    }
    const read = createSelectedPatternSleepPressureReader(f.database, owner);
    for (const [metric, raw] of [
      ['systolic-pressure', 'high'],
      ['diastolic-pressure', 'low'],
    ] as const) {
      const plan = healthPatternPlanFor(
        'asleep-duration',
        metric,
        'following_civil_day',
        'lower_vs_upper_observed',
      )!;
      expect(
        available.find(row => row.planId === plan.id)?.selectedReferenceCount,
      ).toBe(16);
      const result = await read(plan, scope, {
        signal,
        isCurrent: owner.isCurrent,
      });
      if (result.status !== 'ready') throw Error(result.status);
      const compared = compareHealthPattern(
        plan,
        result.exposure,
        result.outcome,
      );
      if (
        compared.status !== 'difference' &&
        compared.status !== 'no_meaningful_difference'
      )
        throw Error(compared.status);
      expect(
        [...compared.lower.pairs, ...compared.upper.pairs].flatMap(pair => [
          ...pair.exposureReferences,
          ...pair.outcomeReferences,
        ]),
      ).toHaveLength(16);
      const exact = result.outcome.observations[0]!.references[0]!;
      expect(result.registry.resolve(exact)?.evidenceId).toBe(raw + '-2');
      expect(await result.registry.revalidateEvidence([exact], signal)).toBe(
        true,
      );
    }
    const plan = healthPatternPlanFor(
      'asleep-duration',
      'systolic-pressure',
      'following_civil_day',
      'lower_vs_upper_observed',
    )!;
    const earlier = await read(plan, scope, {
      signal,
      isCurrent: owner.isCurrent,
    });
    if (earlier.status !== 'ready') throw Error(earlier.status);
    await repo.delete('health_observation', 'low-2');
    expect(await earlier.reproveScope(signal)).toBe(false);
    active = false;
    await expect(
      read(plan, scope, { signal, isCurrent: () => true }),
    ).resolves.toEqual({ status: 'denied' });
  } finally {
    f.close();
  }
});
