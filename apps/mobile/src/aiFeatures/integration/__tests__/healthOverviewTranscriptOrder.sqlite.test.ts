// #3391: the health overview's transcript topic keeps the newest segments.
// HEALTH_OVERVIEW_GROUP_LIMITS.transcripts is 2. The segments are written in
// an order that differs from their times, so only the real database's
// recency sort can produce the expected pair. All rows are synthetic.
import { toolsFor } from '../featureServiceExecution';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { transcriptDatabase } from '../testSupport/transcriptSqliteTestSupport';

const overviewRequest = {
  operationRunId: 'overview',
  operationKey: 'model-selected',
  input: { query: 'current health records', view: 'health_overview' },
  allowedScope: { sourceKinds: ['personal_record' as const] },
  resultLimit: 8,
  maxPayloadBytes: 20 * 1024,
  signal: new AbortController().signal,
};

test('the transcript topic sends the two newest segments, newest first', async () => {
  const { data, close } = await transcriptDatabase([
    { text: 'Synthetic middle note', effectiveAt: '2026-10-05T00:00:00.000Z' },
    { text: 'Synthetic oldest note', effectiveAt: '2026-10-01T00:00:00.000Z' },
    { text: 'Synthetic newest note', effectiveAt: '2026-10-09T00:00:00.000Z' },
  ]);
  try {
    // featureServices.ts passes healthOverview=true for Health Record Summary.
    const tool = toolsFor(
      undefined,
      data,
      new LocalEvidenceReferenceRegistry(),
      6,
      true,
    ).find(candidate => candidate.id === 'local-personal-records')!;
    const result = await tool.search(overviewRequest);
    if ('status' in result) throw new Error('Expected local records');
    const item = result.items.find(entry =>
      entry.content.includes('"topic":"transcripts"'),
    );
    if (!item) throw new Error('Expected the transcript topic');
    const topic = JSON.parse(item.content.slice('health_overview: '.length));
    expect(
      topic.records.map((record: { text: string }) => record.text),
    ).toEqual(['Synthetic newest note', 'Synthetic middle note']);
    expect(item.content).not.toContain('Synthetic oldest note');
  } finally {
    close();
  }
});
