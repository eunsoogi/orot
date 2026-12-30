import { sourcesOpen } from '../../aiFeatures/integration/testSupport/sourcesOpen';
import { materialValues } from '../../aiFeatures/integration/materialValues';
import { HealthObservationSchema } from '@orot/domain';
import type { JsonObject } from '@orot/model-runtime';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { registerHealthContextEvidence } from '../../aiFeatures/integration/healthContextEvidence';
import { createLocalEvidenceData } from '../../healthEvidence/localEvidenceData';
import { parseHealthContextScope } from '../../healthEvidence/healthContext/scope';
import { createHealthContextTool } from '../healthContextTool';

const fromInclusive = '2035-01-01T09:00:00+09:00';
const toExclusive = '2035-01-03T09:00:00+09:00';
const at = '2035-01-02T00:00:00Z';

/** Synthetic rows only. Resting and walking are Apple estimates; the ordinary
 * average reads imported or manual `heart_rate` samples. */
function observation(id: string, concept: string, amount: number) {
  return HealthObservationSchema.parse({
    id,
    effectiveAt: at,
    recordedAt: at,
    ingestedAt: at,
    provenance: {
      origin: 'imported',
      sourceRecordIds: [id.split(':').at(-1)],
      source: { system: 'healthkit' },
    },
    reviewState: { status: 'unreviewed' },
    observationKind: 'measurement',
    concept,
    value: { kind: 'quantity', amount, unit: 'count/min' },
  });
}

async function open() {
  const connection = openSqliteTestDatabase(':memory:');
  await runMigrations(connection.database);
  const repository = createRecordRepository(connection.database);
  for (const row of [
    observation('ordinary-first', 'heart_rate', 90),
    observation('ordinary-second', 'heart_rate', 70),
    observation('healthkit:restingHeartRate:resting', 'resting_heart_rate', 57),
    observation(
      'healthkit:walkingHeartRateAverage:walking',
      'walking_heart_rate_average',
      101,
    ),
  ])
    await repository.put('health_observation', row);
  const read = jest.fn(
    createLocalEvidenceData(connection.database).readHealthContext!,
  );
  return { connection, read };
}

function request(window: JsonObject) {
  return {
    operationRunId: 'synthetic-heart-rate',
    operationKey: 'heart-rate',
    input: { window },
    signal: new AbortController().signal,
    allowedScope: { sourceKinds: ['personal_record' as const] },
    resultLimit: 6,
    maxPayloadBytes: 20480,
  };
}

test.each([
  ['ordinary_average', 80],
  ['resting_heart_rate', 57],
  ['walking_heart_rate_average', 101],
] as const)(
  'local-health-context returns the %s evidence the separate tool returned',
  async (category, meanBpm) => {
    const { connection, read } = await open();
    try {
      const registry = new LocalEvidenceReferenceRegistry();
      const tool = createHealthContextTool(read, registry, 'rag');
      const window = { fromInclusive, toExclusive, timeZone: 'Asia/Seoul' };
      const input = tool.parseInput({
        window: { ...window, heartRate: category },
      });
      expect(input).toEqual({
        topics: ['measurements'],
        detail: 'summary',
        window: { ...window, heartRate: category },
      });
      const batch = await tool.search(request(input!.window as never));
      if ('status' in batch) throw new Error('Expected an evidence batch.');
      // The removed tool read this exact UTC scope and registered it with
      // the same health-context evidence builder.
      const scope = parseHealthContextScope({
        kind: 'health_context_period',
        version: 1,
        topic: 'measurements',
        window: {
          fromInclusive,
          toExclusive,
          timeZone: 'UTC',
          typedHeartRateCategory: category,
        },
      })!;
      const signal = new AbortController().signal;
      const removedRegistry = new LocalEvidenceReferenceRegistry();
      const removed = registerHealthContextEvidence({
        read,
        scope,
        report: await read(scope.window, [scope.topic], signal),
        registry: removedRegistry,
      });
      const [item] = batch.items;
      expect(batch.items).toHaveLength(1);
      // Same model-facing item and the same local source reference.
      expect(item).toEqual(removed);
      expect(registry.resolve(item!)).toEqual(removedRegistry.resolve(removed));
      expect(registry.resolve(item!)?.locator).toEqual(scope);
      expect(item!.content).toContain('"unit":"회/분"');
      expect(materialValues(item!.content)).toBe(
        'typed_heart_rate: ' +
          JSON.stringify({
            category,
            fromInclusive,
            toExclusive,
            unit: 'BPM',
            meanBpm,
            sampleCount: category === 'ordinary_average' ? 2 : 1,
          }),
      );
      expect(batch.coverage).toEqual([
        {
          sourceKind: 'personal_record',
          searchedSourceIds: [item!.sourceId],
          gaps: [],
          truncated: false,
          resultLimit: 6,
          returnedCount: 1,
        },
      ]);
      await expect(sourcesOpen(registry, [item!], signal)).resolves.toBe(true);
    } finally {
      connection.close();
    }
  },
);

test.each([
  {
    name: 'a period over the supported length',
    window: { toExclusive: '2035-02-02T09:00:01+09:00' },
    gap: 'typed_heart_rate_scope_too_large_request_narrower_period',
    reads: 0,
  },
  {
    name: 'workout heart rate without a proven workout',
    window: { heartRate: 'workout_heart_rate' },
    gap: 'workout_heart_rate_exact_association_unavailable',
    reads: 0,
  },
  {
    name: 'a category with no data',
    window: {
      fromInclusive: '2035-01-05T00:00:00Z',
      toExclusive: '2035-01-07T00:00:00Z',
    },
    gap: 'typed_heart_rate_proof_unavailable',
    reads: 1,
  },
])('refuses $name without another category or a zero', async scenario => {
  const { connection, read } = await open();
  try {
    const registry = new LocalEvidenceReferenceRegistry();
    const tool = createHealthContextTool(read, registry, 'rag');
    const window = {
      fromInclusive,
      toExclusive,
      timeZone: 'Asia/Seoul',
      heartRate: 'resting_heart_rate',
      ...scenario.window,
    };
    expect(tool.parseInput({ window })).toBeDefined();
    const batch = await tool.search(request(window));
    expect(batch).toEqual({
      items: [],
      coverage: [
        {
          sourceKind: 'personal_record',
          searchedSourceIds: [],
          gaps: [scenario.gap],
          truncated: false,
          resultLimit: 6,
          returnedCount: 0,
        },
      ],
      conflicts: [],
    });
    expect(read).toHaveBeenCalledTimes(scenario.reads);
    expect(registry.snapshot().entries).toEqual([]);
  } finally {
    connection.close();
  }
});

test('names heart rate only on a Conversation period read', () => {
  const read = jest.fn();
  const window = {
    fromInclusive,
    toExclusive,
    timeZone: 'Asia/Seoul',
    heartRate: 'resting_heart_rate',
  };
  const registry = new LocalEvidenceReferenceRegistry();
  const rag = createHealthContextTool(read, registry, 'rag');
  expect(rag.parseInput({ window, topics: ['measurements'] })).toBeDefined();
  for (const input of [
    { window, topics: ['sleep'] },
    { window, days: 3 },
    { window: { ...window, dataAvailableThrough: toExclusive } },
    { window: { ...window, heartRate: 'heart_rate' } },
    {
      window: {
        ...window,
        heartRate: 'resting_heart_rate',
        doseHistory: { page: 0, pageSize: 1 },
      },
    },
  ])
    expect(rag.parseInput(input)).toBeUndefined();
  // A fixed-period Summary reuses the rag tool without the category field.
  for (const tool of [
    createHealthContextTool(read, registry, 'disease'),
    createHealthContextTool(read, registry, 'visit'),
    createHealthContextTool(read, registry, 'rag', undefined, false, false),
  ]) {
    expect(tool.parseInput({ window })).toBeUndefined();
    expect(JSON.stringify(tool.inputSchema)).not.toContain('heartRate');
    expect(tool.description).not.toContain('heartRate');
  }
  expect(JSON.stringify(rag.inputSchema)).toContain('heartRate');
});
