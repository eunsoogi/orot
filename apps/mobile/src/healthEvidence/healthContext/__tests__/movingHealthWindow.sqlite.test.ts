import { sourcesOpen } from '../../../aiFeatures/integration/testSupport/sourcesOpen';
import { captureConversationSources } from '../../../aiFeatures/integration/captureConversationSources';
import { restoreColdConversationRegistry } from '../../../aiFeatures/integration/restoreColdConversationRegistry';
import { localData } from '../../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { notifyLocalDataCleared } from '../../../storage/localDataClearEvents';
import { createLocalEvidenceData } from '../../localEvidenceData';
import { beginHealthContextReadOperation } from '../healthContextReadOperation';
import { readHealthContextTopics } from '../topicReader';
import { HEALTH_CONTEXT_TOPICS } from '../types';
import {
  earlier,
  expectRecalculation,
  expectReuse,
  firstEnd,
  initialRecord,
  later,
  withMovingHealthFixture,
} from '../testSupport/healthToolLatency/movingHealthFixture';

test('a repeated days call reads no topic again and keeps the measured period', async () => {
  jest.useFakeTimers({ now: Date.parse(firstEnd) });
  try {
    await withMovingHealthFixture(async ({ call }) => {
      const first = await call(firstEnd, { days: 7 });
      jest.setSystemTime(Date.parse(later));
      const second = await call(later, { days: 7 });
      expectReuse(first, second);
      expect(second.timeline.counts).toMatchObject({
        transactions: 0,
        generationReads: 1,
        topicReads: 1,
      });
      expectRecalculation(await call(later, { days: 8 }), later);
    });
  } finally {
    jest.useRealTimers();
  }
});

test('a single selected topic can reuse its own committed period', async () => {
  await withMovingHealthFixture(async ({ call }) => {
    const selected = { topics: ['measurements'] };
    const first = await call(firstEnd, selected);
    expectReuse(first, await call(later, selected));
    // A missing topic means the whole request must use the newer window.
    const next = '2026-11-20T17:02:00.000Z';
    expectRecalculation(await call(next), next);
  });
});

test.each([
  [
    'local midnight',
    '2026-11-21T04:59:59.999Z',
    '2026-11-21T05:00:00.000Z',
    'America/New_York',
  ],
  [
    'a new partial day',
    '2026-11-21T05:00:00.000Z',
    '2026-11-21T05:00:00.001Z',
    'America/New_York',
  ],
  ['zone with the same offset', firstEnd, later, 'America/Toronto'],
  ['backwards clock', later, firstEnd, 'America/New_York'],
])('recalculates on %s', async (_reason, start, end, zone) => {
  await withMovingHealthFixture(async ({ call }) => {
    await call(start);
    expectRecalculation(await call(end, {}, zone), end);
  });
});

test('after a reuse the clock must not retreat even to an exact cached key', async () => {
  await withMovingHealthFixture(async ({ call }) => {
    const first = await call(firstEnd);
    expectReuse(first, await call(later));
    expectRecalculation(await call(firstEnd), firstEnd);
  });
});

test('an explicit end and dose history stay exact even after an implicit call', async () => {
  await withMovingHealthFixture(async ({ call }) => {
    await call(firstEnd);
    const window = {
      fromInclusive: earlier,
      toExclusive: later,
      timeZone: 'America/New_York',
      dataAvailableThrough: later,
    };
    expectRecalculation(await call(later, { window }), later);
    const dose = { ...window, doseHistory: { page: 0, pageSize: 3 } };
    const history = await call(later, { window: dose });
    expect(history.batch.items).toHaveLength(1);
    expect(
      history.registry.resolve(history.batch.items[0]!)?.locator,
    ).toMatchObject({ topic: 'medications', window: dose });
    expect(history.batch.items[0]!.content).toContain('"doseHistory"');
  });
});

test('a new reader, a second database and an app wipe cannot inherit prior results', async () => {
  await withMovingHealthFixture(async ({ call, newReader, records }) => {
    const first = await call(firstEnd);
    expectRecalculation(await newReader()(later), later);
    expectReuse(first, await call(later));
    await records.deleteAllLocalData();
    notifyLocalDataCleared();
    expect((await call(later)).batch.items).toEqual([]);
    await records.put('health_observation', {
      ...initialRecord,
      id: 'after-clear',
    });
    expectRecalculation(await call(later), later);
    // Even a clear notice without a generation advance retires a matching key.
    notifyLocalDataCleared();
    expectRecalculation(await call(later), later);
  });
  await withMovingHealthFixture(async ({ call }) => {
    expectRecalculation(await call(later), later);
  });
});

test('capture and cold conversation restoration use the actual fixed window, also after a record is deleted', async () => {
  await withMovingHealthFixture(async ({ call, database, records }) => {
    const first = await call(firstEnd);
    const second = await call(later);
    expectReuse(first, second);
    const signal = new AbortController().signal;
    const { sources } = await captureConversationSources(
      second.batch.items,
      second.registry,
    );
    expect(sources).toHaveLength(5);
    const window = { toExclusive: firstEnd, dataAvailableThrough: firstEnd };
    for (const source of sources)
      expect(source).toMatchObject({
        kind: 'health_context_period',
        scope: { window },
        reference: { locator: { window } },
      });
    const input = {
      snapshot: second.registry.snapshot(),
      sources,
      data: { ...localData([]).data, ...createLocalEvidenceData(database) },
      signal,
    };
    const restored = await restoreColdConversationRegistry(input);
    expect(restored.snapshot()).toEqual(first.registry.snapshot());
    const item = second.batch.items[1]!;
    expect(await restored.readSource(item, signal)).toMatchObject({
      status: 'available',
      document: { scope: { window }, report: { window } },
    });
    await records.delete('health_observation', initialRecord.id);
    expect(await sourcesOpen(restored, [item], signal)).toBe(false);
    const continued = await restoreColdConversationRegistry(input);
    expect(continued.snapshot()).toEqual(first.registry.snapshot());
    expect(await sourcesOpen(continued, [item], signal)).toBe(false);
  });
});

test('a scoped operation forwards the moving period but never exports it after disposal', async () => {
  await withMovingHealthFixture(async ({ database }) => {
    const data = createLocalEvidenceData(database);
    const operation = beginHealthContextReadOperation(data.readHealthContext!)!;
    const request = async (endAt: string) => {
      const window = await data.resolveHealthContextWindow!(
        undefined,
        endAt,
        'America/New_York',
      );
      return readHealthContextTopics(
        operation.read,
        window!,
        HEALTH_CONTEXT_TOPICS,
        undefined,
        undefined,
        'available',
      );
    };
    try {
      const first = await request(firstEnd);
      const second = await request(later);
      expect(second).toEqual(first);
      expect(second[0]!.window.toExclusive).toBe(firstEnd);
    } finally {
      operation.dispose();
    }
    expect((await request(later))[0]!.window.toExclusive).toBe(later);
  });
});
