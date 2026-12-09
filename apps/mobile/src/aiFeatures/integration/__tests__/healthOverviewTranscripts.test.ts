import { toolsFor } from '../featureServiceExecution';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { compoundEvidenceReferences } from '../compoundEvidenceReferences';
import { healthOverviewTestFixture } from '../testSupport/healthOverviewTestSupport';
import { localData, candidatesForInventory } from '../featureServiceFixtures';
import { inventory } from '../testSupport/personalEvidenceTestSupport';

// Health Record Summary calls toolsFor(..., summary) with the default feature;
// Conversation calls toolsFor(..., true, 'rag'). Both read one overview kind set.
const routes = [
  ['Health Record Summary', 'disease'],
  ['Conversation', 'rag'],
] as const;

async function overview(feature: 'disease' | 'rag') {
  const fixture = await healthOverviewTestFixture({ transcripts: true });
  const source = localData([]);
  const data = {
    ...source.data,
    repository: fixture.source,
    readCandidates: jest.fn(async () =>
      candidatesForInventory(inventory(fixture.records)),
    ),
    loadCurrentChunks: jest.fn(async () => fixture.chunks),
  };
  const registry = new LocalEvidenceReferenceRegistry();
  const tools = toolsFor(undefined, data, registry, 8, true, feature);
  const tool = tools.find(
    candidate => candidate.id === 'local-personal-records',
  )!;
  const result = await tool.search({
    operationRunId: `overview-${feature}`,
    operationKey: 'model-selected',
    input: { query: 'current health records', view: 'health_overview' },
    allowedScope: { sourceKinds: ['personal_record'] },
    resultLimit: 8,
    maxPayloadBytes: 20 * 1024,
    signal: new AbortController().signal,
  });
  if ('status' in result) throw new Error('Expected local overview');
  return { result, registry };
}

test.each(routes)(
  '%s overview includes a recordings group with the transcript text',
  async (_name, feature) => {
    const { result, registry } = await overview(feature);
    const recordings = result.items.filter(item =>
      item.content.startsWith('health_overview: {"topic":"recordings"'),
    );
    expect(recordings).toHaveLength(1);
    const value = JSON.parse(
      recordings[0]!.content.slice('health_overview: '.length),
    );
    expect(value.records).toEqual([
      expect.objectContaining({
        kind: 'transcript_segment',
        text: '합성 녹음 전사 문장',
        audioRange: { startMs: 250, endMs: 1800 },
      }),
    ]);
    // Local identities stay out of the model-facing text.
    expect(recordings[0]!.content).not.toContain('private-');
    // The other topics are still present beside the new group.
    expect(
      result.items.some(item =>
        item.content.startsWith('health_overview: {"topic":"symptoms"'),
      ),
    ).toBe(true);

    // The group opens to its original transcript and passes the deletion guard.
    const read = await registry.readSource(
      recordings[0]!,
      new AbortController().signal,
    );
    if (
      read.status !== 'available' ||
      read.document.sourceKind !== 'personal_record'
    )
      throw new Error('Missing transcript original');
    // The recording file travels with its transcript as the source document.
    expect(read.document.records.map(row => row.kind)).toEqual([
      'transcript_segment',
      'source_record',
    ]);
    const original = registry.resolve(recordings[0]!)!;
    expect(
      compoundEvidenceReferences(original)?.map(member => member.locator),
    ).toEqual([{ kind: 'audio_time_range', startMs: 250, endMs: 1800 }]);
    expect(
      await registry.revalidateEvidence(
        recordings,
        new AbortController().signal,
      ),
    ).toBe(true);
  },
);
