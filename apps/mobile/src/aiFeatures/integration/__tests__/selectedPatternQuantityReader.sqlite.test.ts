import { healthObservation } from '../../../../../../packages/storage/__tests__/localQueryTestSupport';
import { createRecordRepository } from '@orot/storage';
import {
  reportObservation,
  prepareReportDatabase,
} from '../testSupport/dailyReportFailureStageFixtures';
import { openFinalSaveSqlite } from '../../../storage/testSupport/finalSaveSqlite';
import { initializeMemoryOnlyTempStore } from '../../../storage/memoryOnlyTempStore';
import { createHealthContextReader } from '../../../healthEvidence/healthContext/reader';
import { healthPatternPlanFor } from '../../../healthEvidence/healthContext/healthPatternCatalog';
import { compareHealthPattern } from '../../../healthEvidence/healthContext/healthPatternComparison';
import { createSelectedPatternQuantityReader } from '../selectedPatternQuantityReader';

test('selected canonical SQLite quantity rows include only the two chosen exact originals; paired metadata and archived evidence stay local', async () => {
  const f = openFinalSaveSqlite(true);
  try {
    await prepareReportDatabase(f.database);
    const repository = createRecordRepository(f.database);
    for (let i = 1; i <= 8; i++) {
      const at = '2035-01-0' + i + 'T12:00:00Z';
      for (const [kind, concept, unit, amount] of [
        ['weight', 'body_mass', 'kg', 69 + i],
        ['systolic', 'blood pressure systolic', 'mmHg', 100 + i * 9],
        ['diastolic', 'blood pressure diastolic', 'mmHg', 60 + i],
        ['unrelated', 'heart_rate', 'count/min', 72],
      ] as const) {
        await repository.put('health_observation', {
          ...reportObservation,
          id: kind + '-' + i,
          concept,
          value: { kind: 'quantity', unit, amount },
          effectiveAt: at,
          recordedAt: at,
          ingestedAt: at,
        });
      }
    }
    await initializeMemoryOnlyTempStore(f.database);
    const plan = healthPatternPlanFor(
      'body-mass',
      'systolic-pressure',
      'same_civil_day',
      'lower_vs_upper_observed',
    )!;
    const scope = {
      window: {
        fromInclusive: '2035-01-01T00:00:00Z',
        toExclusive: '2035-01-29T00:00:00Z',
        timeZone: 'UTC',
      },
    };
    // Latest main's ordinary report still reads its normal cohorts without opening original rows.
    const ordinary = await createHealthContextReader(f.database)(scope.window, [
      'measurements',
    ]);
    expect(
      ordinary.quantities.find(series => series.concept === 'heart_rate')?.days,
    ).toHaveLength(8);
    expect(
      ordinary.quantities.find(series => series.concept === 'body_mass')
        ?.days[0],
    ).toMatchObject({ mean: 70, samples: 1 });
    expect(
      ordinary.quantities.some(series =>
        series.days.some(day => day.selectedSingleRecord !== undefined),
      ),
    ).toBe(false);
    let current = true;
    const reads: string[] = [];
    f.hooks.afterStatement = sql => {
      if (sql.includes('selected_payload')) reads.push(sql);
    };
    const owner = {
      isCurrent: () => current,
      protectedDataAvailable: async () => current,
    };
    const project = createSelectedPatternQuantityReader(f.database, owner);
    const signal = new AbortController().signal;
    current = false;
    await expect(
      project(plan, scope, { signal, isCurrent: () => true }),
    ).resolves.toEqual({ status: 'denied' });
    expect(reads).toHaveLength(0);
    current = true;
    let launchCurrent = true;
    const result = await project(plan, scope, {
      signal,
      isCurrent: () => launchCurrent,
    });
    expect(result.status).toBe('ready');
    if (result.status !== 'ready')
      throw Error('Missing protected selected projection');
    expect(reads).toHaveLength(1);
    expect(result.exposure.observations).toHaveLength(8);
    expect(result.outcome.observations).toHaveLength(8);
    const originals = [
      ...result.exposure.observations,
      ...result.outcome.observations,
    ].flatMap(row =>
      row.references.map(ref => result.registry.resolve(ref)?.evidenceId),
    );
    expect(originals).toEqual([
      ...Array.from({ length: 8 }, (_, i) => 'weight-' + (i + 1)),
      ...Array.from({ length: 8 }, (_, i) => 'systolic-' + (i + 1)),
    ]);
    expect(
      compareHealthPattern(plan, result.exposure, result.outcome),
    ).toMatchObject({ status: 'difference', outcomeDifference: 36 });
    expect(await result.reproveScope(signal)).toBe(true);
    launchCurrent = false;
    expect(await result.reproveSourceOwner(signal)).toBe(true);
    await repository.delete('health_observation', 'diastolic-1');
    expect(await result.reproveScope(signal)).toBe(false);
    expect(await result.reproveSourceOwner(signal)).toBe(true);
    current = false;
    expect(await result.reproveSourceOwner(signal)).toBe(false);
  } finally {
    f.close();
  }
});

test('Steps uses precisely grouped same-day packets, including recorded 0, and rejects the overlapping cohort', async () => {
  const f = openFinalSaveSqlite(true);
  try {
    await prepareReportDatabase(f.database);
    const repo = createRecordRepository(f.database);
    const sample = async (
      day: number,
      id: string,
      count: number,
      from = '08:00',
      to = '09:00',
      device = 'Synthetic device',
    ) => {
      const at = '2035-01-0' + day + 'T' + from + ':00Z';
      const end = '2035-01-0' + day + 'T' + to + ':00Z';
      const body = healthObservation(
        id,
        'step_count',
        at,
        'healthkit',
        'imported',
        end,
      );
      await repo.put('health_observation', {
        ...body,
        ingestedAt: at,
        provenance: {
          ...body.provenance,
          source: {
            ...body.provenance.source!,
            sourceIdentifier: 'steps.stock',
            productType: device,
          },
        },
        value: { kind: 'quantity', unit: 'count', amount: count },
      });
    };
    for (let day = 1; day <= 8; day++) {
      const at = '2035-01-0' + day + 'T12:00:00Z';
      await repo.put('health_observation', {
        ...reportObservation,
        id: 'mass-' + day,
        concept: 'body_mass',
        value: { kind: 'quantity', unit: 'kg', amount: 67 + day },
        effectiveAt: at,
        recordedAt: at,
        ingestedAt: at,
      });
      await sample(day, 'packet-' + day, day === 1 ? 0 : day * 100);
    }
    await sample(1, 'another-zero', 0, '10:00', '11:00');
    await initializeMemoryOnlyTempStore(f.database);
    const scope = {
      window: {
        fromInclusive: '2035-01-01T00:00:00Z',
        toExclusive: '2035-01-29T00:00:00Z',
        timeZone: 'UTC',
      },
    };
    const plan = healthPatternPlanFor(
      'steps',
      'body-mass',
      'same_civil_day',
      'lower_vs_upper_observed',
    )!;
    const owner = {
      isCurrent: () => true,
      protectedDataAvailable: async () => true,
    };
    const read = createSelectedPatternQuantityReader(f.database, owner);
    const signal = new AbortController().signal;
    const args = { signal, isCurrent: () => true };
    const result = await read(plan, scope, args);
    expect(result.status).toBe('ready');
    if (result.status !== 'ready')
      throw Error('Missing exact Steps contributors under same owner.');
    const day = result.exposure.observations[0]!;
    expect(day).toMatchObject({ value: 0, count: 2 });
    expect(day.references).toHaveLength(1);
    await expect(
      result.registry.readSource(day.references[0]!, signal),
    ).resolves.toMatchObject({
      status: 'available',
      document: {
        sourceKind: 'personal_record',
        records: expect.arrayContaining([
          expect.objectContaining({
            record: expect.objectContaining({ id: 'packet-1' }),
          }),
          expect.objectContaining({
            record: expect.objectContaining({ id: 'another-zero' }),
          }),
        ]),
      },
    });
    expect(
      compareHealthPattern(plan, result.exposure, result.outcome),
    ).toMatchObject({ status: 'difference', outcomeDifference: 4 });
    await sample(3, 'overlap', 20, '08:15', '09:15');
    expect(await result.reproveScope(signal)).toBe(false);
    await expect(read(plan, scope, args)).resolves.toEqual({
      status: 'non-comparable',
    });
  } finally {
    f.close();
  }
});
