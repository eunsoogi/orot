import { toolsFor } from '../featureServiceExecution';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { healthOverviewTestFixture } from '../testSupport/healthOverviewTestSupport';
import { localData, candidatesForInventory } from '../featureServiceFixtures';
import { inventory } from '../testSupport/personalEvidenceTestSupport';

const overviewRequest = {
  operationRunId: 'overview',
  operationKey: 'model-selected',
  input: { query: 'current health records', view: 'health_overview' },
  allowedScope: { sourceKinds: ['personal_record' as const] },
  resultLimit: 8,
  maxPayloadBytes: 20 * 1024,
  signal: new AbortController().signal,
};

async function personalTool(
  healthOverview: boolean,
  feature?: 'disease' | 'rag',
  transcripts = 1,
) {
  const fixture = await healthOverviewTestFixture({ transcripts });
  const source = localData([]);
  const data = {
    ...source.data,
    repository: fixture.source,
    readCandidates: jest.fn(async () =>
      candidatesForInventory(inventory(fixture.records)),
    ),
    loadCurrentChunks: jest.fn(async () => fixture.chunks),
  };
  const tools = toolsFor(
    undefined,
    data,
    new LocalEvidenceReferenceRegistry(),
    6,
    healthOverview,
    feature,
  );
  return tools.find(tool => tool.id === 'local-personal-records')!;
}

function transcriptTopic(items: readonly { content: string }[]) {
  const item = items.find(entry =>
    entry.content.includes('"topic":"transcripts"'),
  );
  return item && JSON.parse(item.content.slice('health_overview: '.length));
}

// featureServices.ts passes healthOverview=true for Health Record Summary.
test('the Health Record Summary overview includes a recording transcript topic', async () => {
  const tool = await personalTool(true);
  const result = await tool.search(overviewRequest);
  if ('status' in result) throw new Error('Expected local records');
  // Six existing topics plus transcripts; the per-search limit of 6 must not drop one.
  expect(result.items).toHaveLength(7);
  expect(transcriptTopic(result.items)).toEqual({
    topic: 'transcripts',
    selection: 'bounded_recent_samples_not_exhaustive',
    records: [
      expect.objectContaining({
        kind: 'transcript_segment',
        text: '예시 녹음 전사 문장',
        audioRange: { startMs: 5_000, endMs: 12_000 },
      }),
    ],
    sensorSummaries: [],
  });
  expect(JSON.stringify(result.items)).not.toContain('private-');
});

// conversationToolBundle.ts reads the same common set with feature 'rag'.
test('the Conversation overview includes the same transcript topic', async () => {
  const tool = await personalTool(true, 'rag');
  const result = await tool.search(overviewRequest);
  if ('status' in result) throw new Error('Expected local records');
  expect(result.items).toHaveLength(7);
  expect(transcriptTopic(result.items)?.records).toEqual([
    expect.objectContaining({ text: '예시 녹음 전사 문장' }),
  ]);
});

// HEALTH_OVERVIEW_GROUP_LIMITS.transcripts: three segments in the period,
// the first two in read order reach the model input.
test('the transcript topic sends at most two segments', async () => {
  const tool = await personalTool(true, undefined, 3);
  const result = await tool.search(overviewRequest);
  if ('status' in result) throw new Error('Expected local records');
  expect(
    transcriptTopic(result.items)?.records.map(
      (record: { text: string; audioRange: { startMs: number } }) => [
        record.text,
        record.audioRange.startMs,
      ],
    ),
  ).toEqual([
    ['예시 녹음 전사 문장', 5_000],
    ['예시 녹음 전사 문장 2', 15_000],
  ]);
  expect(JSON.stringify(result.items)).not.toContain('예시 녹음 전사 문장 3');
});

test('the request result limit still bounds the overview topics', async () => {
  const tool = await personalTool(true);
  const result = await tool.search({ ...overviewRequest, resultLimit: 6 });
  if ('status' in result) throw new Error('Expected local records');
  expect(result.items).toHaveLength(6);
});

// Disease Possibility (healthOverview=false) has no overview view; it reads
// transcripts through ordinary query search instead.
test('Disease Possibility does not offer the overview view', async () => {
  const tool = await personalTool(false);
  expect(
    tool.parseInput({ query: 'health', view: 'health_overview' }),
  ).toBeUndefined();
});
