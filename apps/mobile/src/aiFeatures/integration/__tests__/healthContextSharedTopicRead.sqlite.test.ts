import { createHealthContextReader } from '../../../healthEvidence/healthContext/reader';
import { healthContextTopicReader } from '../../../healthEvidence/healthContext/topicReader';
import { healthContextRevision } from '../../../healthEvidence/healthContext/scope';
import {
  HEALTH_CONTEXT_TOPICS,
  type HealthContextReport,
  type HealthContextTopic,
} from '../../../healthEvidence/healthContext/types';
import {
  call,
  fixture,
  window,
} from '../testSupport/healthContextSharedTopicFixture';

const subsets = (topics: readonly HealthContextTopic[]) =>
  topics
    .reduce<HealthContextTopic[][]>(
      (all, topic) => [...all, ...all.map(subset => [...subset, topic])],
      [[]],
    )
    .filter(subset => subset.length > 0);

test('every topic combination and detail returns the bytes of one read per topic', async () => {
  const f = await fixture();
  try {
    const combinations = [
      ...subsets(HEALTH_CONTEXT_TOPICS),
      [...HEALTH_CONTEXT_TOPICS].reverse(),
      ['sleep', 'measurements', 'sleep', 'activity'] as HealthContextTopic[],
    ];
    for (const topics of combinations)
      for (const detail of ['summary', 'weekly', 'daily'])
        for (const feature of ['rag', 'disease'] as const) {
          const input = { topics, detail };
          const before = await call(f.database, input, {
            shared: false,
            feature,
          });
          const after = await call(f.database, input, {
            shared: true,
            feature,
          });
          expect(after.json).toBe(before.json);
        }
    const defaults = await call(f.database, {}, { shared: true });
    expect(defaults.json).toBe(
      (await call(f.database, {}, { shared: false })).json,
    );
    expect(JSON.parse(defaults.json).result.items).toHaveLength(5);
  } finally {
    f.close();
  }
});

test('per-topic reports and revisions equal single-topic reads', async () => {
  const f = await fixture();
  try {
    for (const period of [
      window,
      { ...window, dataAvailableThrough: '2026-10-20T00:00:00Z' },
      { ...window, timeZone: 'UTC' },
    ])
      for (const topics of subsets(HEALTH_CONTEXT_TOPICS)) {
        const single = createHealthContextReader(f.database);
        const before: HealthContextReport[] = [];
        for (const topic of topics) before.push(await single(period, [topic]));
        const shared = await healthContextTopicReader(
          createHealthContextReader(f.database),
        )!(period, topics);
        expect(JSON.stringify(shared)).toBe(JSON.stringify(before));
        topics.forEach((topic, index) => {
          const scope = {
            kind: 'health_context_period' as const,
            version: 1 as const,
            topic,
            window: period,
          };
          expect(healthContextRevision(scope, shared[index]!)).toBe(
            healthContextRevision(scope, before[index]!),
          );
        });
      }
  } finally {
    f.close();
  }
});

test('topics without records return the same empty reports', async () => {
  const f = await fixture(true);
  try {
    for (const detail of ['summary', 'daily']) {
      const before = await call(f.database, { detail }, { shared: false });
      const after = await call(f.database, { detail }, { shared: true });
      expect(after.json).toBe(before.json);
    }
  } finally {
    f.close();
  }
});

test('topics past the result limit are not read, and payload gaps stay the same', async () => {
  const f = await fixture();
  try {
    const topics = ['sleep', 'symptoms', 'measurements', 'activity'];
    f.reset();
    const after = await call(
      f.database,
      { topics },
      { shared: true, request: { resultLimit: 2 } },
    );
    expect(f.counts).toMatchObject({ transactions: 1, quantityStatements: 0 });
    const before = await call(
      f.database,
      { topics },
      { shared: false, request: { resultLimit: 2 } },
    );
    expect(after.json).toBe(before.json);
    expect(JSON.parse(after.json).result.coverage[0].gaps).toEqual([
      'topic_result_limit_reached',
    ]);
    for (const maxPayloadBytes of [1, 1_500, 3_000, 6_000])
      for (const resultLimit of [1, 2, 5]) {
        const limits = { resultLimit, maxPayloadBytes };
        const one = await call(
          f.database,
          {},
          { shared: false, request: limits },
        );
        const shared = await call(
          f.database,
          {},
          { shared: true, request: limits },
        );
        expect(shared.json).toBe(one.json);
      }
  } finally {
    f.close();
  }
});

test('a restricted scope reads nothing and returns the same gap', async () => {
  const f = await fixture();
  try {
    for (const allowedScope of [
      { sourceKinds: ['external_medical' as const] },
      { sourceKinds: ['personal_record' as const], sourceIds: ['x'] },
    ]) {
      f.reset();
      const after = await call(
        f.database,
        {},
        { shared: true, request: { allowedScope } },
      );
      expect(f.counts.statements).toBe(0);
      const before = await call(
        f.database,
        {},
        { shared: false, request: { allowedScope } },
      );
      expect(after.json).toBe(before.json);
    }
  } finally {
    f.close();
  }
});

test('a period limit is read inside its bounds, shared or one topic at a time', async () => {
  const f = await fixture();
  try {
    const options = {
      request: {
        allowedScope: {
          sourceKinds: ['personal_record' as const],
          timeRange: window,
        },
      },
    };
    const before = await call(f.database, {}, { shared: false, ...options });
    const after = await call(f.database, {}, { shared: true, ...options });
    expect(after.json).toBe(before.json);
    expect(JSON.parse(after.json).result.items).toHaveLength(5);
  } finally {
    f.close();
  }
});

test('dose history requests behave as before', async () => {
  const f = await fixture();
  try {
    const input = {
      window: { ...window, doseHistory: { page: 0, pageSize: 5 } },
    };
    const before = await call(f.database, input, { shared: false });
    const after = await call(f.database, input, { shared: true });
    expect(after.json).toBe(before.json);
    expect(JSON.parse(after.json).result.items).toHaveLength(1);
  } finally {
    f.close();
  }
});

test('an empty topic list is rejected before any database access', async () => {
  const f = await fixture();
  try {
    for (const shared of [true, false]) {
      await expect(
        call(f.database, { topics: [] }, { shared }),
      ).rejects.toThrow('Invalid or cancelled health context request.');
    }
    expect(f.counts.statements).toBe(0);
  } finally {
    f.close();
  }
});
