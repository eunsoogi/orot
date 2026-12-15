import { createRecordRepository } from '@orot/storage';
import { healthPatternPlanFor } from '../../../healthEvidence/healthContext/healthPatternCatalog';
import { compareHealthPattern } from '../../../healthEvidence/healthContext/healthPatternComparison';
import {
  weekdayQuantityAvailability,
  weekdayQuantityMetrics,
} from '../../../healthEvidence/healthContext/healthPatternWeekdayQuantity';
import { readHealthPatternMeasurementAggregates } from '../../../healthEvidence/healthContext/healthPatternMeasurementReader';
import { createHealthContextReader } from '../../../healthEvidence/healthContext/reader';
import { initializeMemoryOnlyTempStore } from '../../../storage/memoryOnlyTempStore';
import { openFinalSaveSqlite } from '../../../storage/testSupport/finalSaveSqlite';
import { createSelectedPatternWeekdayQuantityReader } from '../selectedPatternWeekdayQuantityReader';
import {
  prepareReportDatabase,
  reportObservation,
} from '../testSupport/dailyReportFailureStageFixtures';

test('observed local weekdays and weekends use exactly the owned mass/paired pressure singleton sources', async () => {
  const fixture = openFinalSaveSqlite(true);
  try {
    await prepareReportDatabase(fixture.database);
    await initializeMemoryOnlyTempStore(fixture.database);
    const repository = createRecordRepository(fixture.database);
    const weekendDays: number[] = [];
    for (let d = 2; d <= 21; d++) {
      // Friday UTC evening can be Saturday in the selected civil zone.
      const stamp = new Date(Date.UTC(2035, 0, d - 1, 18)).toISOString();
      const dayOfWeek = new Date(Date.UTC(2035, 0, d)).getUTCDay();
      const weekend = dayOfWeek === 0 || dayOfWeek === 6;
      if (weekend) weekendDays.push(d);
      const params = [
        ['mass', 'body_mass', 'kg', weekend ? 72 : 70, 'synthetic.scale'],
        [
          'high',
          'blood pressure systolic',
          'mmHg',
          weekend ? 120 : 110,
          'synthetic.cuff',
        ],
        [
          'low',
          'blood pressure diastolic',
          'mmHg',
          weekend ? 74 : 70,
          'synthetic.cuff',
        ],
      ] as const;
      for (const [id, concept, unit, amount, sensor] of params)
        await repository.put('health_observation', {
          ...reportObservation,
          id: id + '-' + d,
          concept,
          effectiveAt: stamp,
          recordedAt: stamp,
          ingestedAt: stamp,
          value: { kind: 'quantity', amount, unit },
          provenance: {
            ...reportObservation.provenance,
            origin: 'imported',
            source: {
              system: 'healthkit',
              sourceIdentifier: sensor,
              productType: 'synthetic',
            },
            sourceRecordIds: [id + '-' + d],
          },
        });
    }
    const window = {
      fromInclusive: '2035-01-01T15:00:00Z',
      toExclusive: '2035-01-22T15:00:00Z',
      timeZone: 'Asia/Seoul',
    };
    const scope = { window };
    const signal = new AbortController().signal;
    let active = true;
    const current = () => active;
    const owner = {
      isCurrent: current,
      protectedDataAvailable: async () => active,
    };
    const read = createSelectedPatternWeekdayQuantityReader(
      fixture.database,
      owner,
    );
    const summary = await readHealthPatternMeasurementAggregates(
      createHealthContextReader(fixture.database),
      window,
      signal,
      current,
    );
    if (!summary) throw Error('missing protected aggregate');
    const offers = weekdayQuantityAvailability(
      summary.summary.days,
      summary.summary.quantities,
      () => true,
    );
    expect(offers).toHaveLength(3);
    for (const metric of weekdayQuantityMetrics) {
      const plan = healthPatternPlanFor(
        metric,
        metric,
        'same_civil_day',
        'weekday_vs_weekend_observed',
      )!;
      expect(offers).toContainEqual(
        expect.objectContaining({
          planId: plan.id,
          lowerCount: 20 - weekendDays.length,
          upperCount: weekendDays.length,
          selectedReferenceCount: 20,
        }),
      );
      const before = jest.fn();
      fixture.hooks.beforeStatement = before;
      await expect(
        read({ ...plan }, scope, { signal, isCurrent: current }),
      ).resolves.toEqual({ status: 'non-comparable' });
      expect(before).not.toHaveBeenCalled();
      fixture.hooks.beforeStatement = undefined;
      const result = await read(plan, scope, { signal, isCurrent: current });
      if (result.status !== 'ready') throw Error(result.status);
      expect(result.exposure).toBe(result.outcome);
      const comparison = compareHealthPattern(
        plan,
        result.exposure,
        result.outcome,
      );
      expect(comparison).toMatchObject({
        status:
          metric === 'diastolic-pressure'
            ? 'no_meaningful_difference'
            : 'difference',
        lower: { pairs: expect.any(Array) },
        upper: { pairs: expect.any(Array) },
      });
      if (
        comparison.status !== 'difference' &&
        comparison.status !== 'no_meaningful_difference'
      )
        throw Error(comparison.status);
      expect(comparison.lower.pairs).toHaveLength(20 - weekendDays.length);
      expect(comparison.upper.pairs).toHaveLength(weekendDays.length);
      expect(
        new Set(
          [...comparison.lower.pairs, ...comparison.upper.pairs].flatMap(pair =>
            [...pair.exposureReferences, ...pair.outcomeReferences].map(
              ref => ref.evidenceId,
            ),
          ),
        ).size,
      ).toBe(20);
      const alias = result.outcome.observations[0]!.references[0]!;
      const prefix =
        metric === 'body-mass'
          ? 'mass'
          : metric === 'systolic-pressure'
            ? 'high'
            : 'low';
      expect(result.registry.resolve(alias)?.evidenceId).toBe(prefix + '-2');
      expect(await result.registry.revalidateEvidence([alias], signal)).toBe(
        true,
      );
    }
    const pressure = healthPatternPlanFor(
      'systolic-pressure',
      'systolic-pressure',
      'same_civil_day',
      'weekday_vs_weekend_observed',
    )!;
    const old = await read(pressure, scope, { signal, isCurrent: current });
    if (old.status !== 'ready') throw Error(old.status);
    for (const day of weekendDays.slice(3))
      await repository.delete('health_observation', 'low-' + day);
    expect(await old.reproveScope(signal)).toBe(false);
    const remaining = await read(pressure, scope, {
      signal,
      isCurrent: current,
    });
    if (remaining.status !== 'ready') throw Error(remaining.status);
    const reduced = compareHealthPattern(
      pressure,
      remaining.exposure,
      remaining.outcome,
    );
    if (reduced.status !== 'difference') throw Error(reduced.status);
    expect(reduced.lower.mean).toBeCloseTo(110, 10);
    expect(reduced.upper.mean).toBeCloseTo(120, 10);
    expect(reduced.lower.pairs).toHaveLength(20 - weekendDays.length);
    expect(reduced.upper.pairs).toHaveLength(3);
    for (const day of weekendDays.slice(0, 3))
      await repository.delete('health_observation', 'low-' + day);
    await expect(
      read(pressure, scope, { signal, isCurrent: current }),
    ).resolves.toEqual({ status: 'non-comparable' });
    active = false;
    await expect(
      read(pressure, scope, { signal, isCurrent: () => true }),
    ).resolves.toEqual({ status: 'denied' });
  } finally {
    fixture.close();
  }
});
