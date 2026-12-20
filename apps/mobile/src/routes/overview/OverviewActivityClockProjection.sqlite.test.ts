import { createRecordRepository } from '@orot/storage';
import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import { ensureHealthContextGeneration } from '../../healthEvidence/healthContext/generation';
import { projectOverviewDisplaySteps } from './overviewDisplaySteps';
import { projectOverviewMetricSnapshot } from './metricLoader';
import { readOverviewMetricSnapshot } from './metricReadCancellation';

const at = (day: number, hour: number, minute = 0) =>
  new Date(2035, 0, day, hour, minute);
const watch = {
  system: 'healthkit',
  sourceIdentifier: 'synthetic-watch',
  sourceName: 'Synthetic Watch',
  productType: 'Watch0,0',
};

test.each(['today', 'yesterday'] as const)(
  'an already stored %s steps interval alters the displayed projection solely as wall clock advances',
  period =>
    withMigratedDatabase(async ({ database }) => {
      await ensureHealthContextGeneration(database);
      const records = createRecordRepository(database);
      const put = (id: string, start: Date, end: Date, amount: number) =>
        records.put('health_observation', {
          id,
          effectiveAt: start.toISOString(),
          endedAt: end.toISOString(),
          recordedAt: end.toISOString(),
          ingestedAt: end.toISOString(),
          observationKind: 'measurement',
          concept: 'step_count',
          value: { kind: 'quantity', amount, unit: 'count' },
          reviewState: { status: 'unreviewed' },
          provenance: {
            origin: 'imported',
            sourceRecordIds: [id],
            source: watch,
          },
        });
      await put('today-seed', at(14, 8), at(14, 9), 100);
      await put('yesterday-seed', at(13, 8), at(13, 9), 50);
      const day = period === 'today' ? 14 : 13;
      await put('timed-packet', at(day, 11), at(day, 12), 400);
      const read = (now: Date) =>
        readOverviewMetricSnapshot(database, undefined, async tx => {
          const { deferredSteps } = await projectOverviewMetricSnapshot(
            tx,
            now,
            ['steps'],
            undefined,
            'overview-display',
          );
          const value =
            deferredSteps &&
            (await projectOverviewDisplaySteps(tx, deferredSteps));
          if (!value || value === 'partial-empty')
            throw Error('Expected canonical Steps');
          return value;
        });
      const start = await read(at(14, 10));
      const exact = await read(at(14, 11));
      const during = await read(at(14, 11, 5));
      const end = await read(at(14, 12));
      expect(start.latest.value).toBe(100);
      expect(exact.sameTimeSteps).toEqual(start.sameTimeSteps);
      expect(start.sameTimeSteps).toMatchObject({ previous: 50, recent: 100 });
      expect(during.latest.value).toBe(100);
      expect(during.sameTimeSteps).toBeUndefined();
      expect(end.latest.value).toBe(period === 'today' ? 500 : 100);
      expect(end.sameTimeSteps).toMatchObject(
        period === 'today'
          ? { previous: 50, recent: 500 }
          : { previous: 450, recent: 100 },
      );
      expect(end.source).toBe('Synthetic Watch');
      expect(await records.list('health_observation')).toHaveLength(3);
    }),
);

test('local exercise uses the original distinct sessions and half-open start cut, not heart or elapsed time', () =>
  withMigratedDatabase(async ({ database }) => {
    await ensureHealthContextGeneration(database);
    const records = createRecordRepository(database);
    const first = '11111111-1111-4111-8111-111111111111';
    const second = '22222222-2222-4222-8222-222222222222';
    const third = '33333333-3333-4333-8333-333333333333';
    const put = (
      sourceId: string,
      hour: number,
      amount: number,
      alias = false,
    ) =>
      records.put('health_observation', {
        id: alias
          ? 'synthetic-original-alias'
          : 'healthkit:workouts:' + sourceId,
        effectiveAt: at(14, hour).toISOString(),
        endedAt: at(14, hour + 1).toISOString(),
        recordedAt: at(14, hour + 1).toISOString(),
        ingestedAt: at(14, hour + 1).toISOString(),
        observationKind: 'measurement',
        concept: 'workout_duration',
        workout: { activityType: 37, activityName: 'running' },
        value: { kind: 'quantity', amount, unit: 'min' },
        reviewState: { status: 'unreviewed' },
        provenance: {
          origin: 'imported',
          sourceRecordIds: [sourceId],
          source: watch,
        },
      });
    await put(first, 8, 20);
    await put(second, 11, 30);
    await put(second, 11, 30, true);
    await put(third, 11, 30);
    const read = (now: Date) =>
      readOverviewMetricSnapshot(database, undefined, async tx => {
        const stock = await projectOverviewMetricSnapshot(
          tx,
          now,
          ['workouts'],
          undefined,
          'overview-display',
        );
        const scoped = await projectOverviewMetricSnapshot(
          tx,
          now,
          ['workouts'],
          undefined,
          'overview-display',
          'workouts',
        );
        expect(scoped).toEqual(stock);
        return scoped.metrics.workouts;
      });
    expect((await read(at(14, 10)))?.latest.value).toBe(20);
    expect((await read(at(14, 11)))?.latest.value).toBe(20);
    const advanced = await read(at(14, 11, 5));
    expect(advanced?.latest.value).toBe(80);
    expect(advanced?.source).toContain('Synthetic Watch');
    expect((await read(at(14, 12)))?.latest.value).toBe(80);
    expect(await records.list('health_observation')).toHaveLength(4);
  }));
