import { withCanonicalTranscriptEvidence } from '../testSupport/canonicalTranscriptEvidenceFixture';
import { runTranscriptToolFlow } from '../testSupport/transcriptToolModelFixture';

const cases = [
  {
    name: 'recency',
    rows: [
      {
        text: 'Synthetic middle note',
        effectiveAt: '2026-10-05T00:00:00.000Z',
      },
      {
        text: 'Synthetic oldest note',
        effectiveAt: '2026-10-01T00:00:00.000Z',
      },
      {
        text: 'Synthetic newest note',
        effectiveAt: '2026-10-09T00:00:00.000Z',
      },
    ],
    included: ['Synthetic newest note', 'Synthetic middle note'],
    excluded: ['Synthetic oldest note'],
  },
  {
    name: 'same-time sibling IDs',
    rows: [
      {
        text: 'Synthetic third sibling',
        transcriptId: 'transcript-z',
        effectiveAt: '2026-10-05T00:00:00.000Z',
      },
      {
        text: 'Synthetic following sibling',
        transcriptId: 'transcript-c',
        effectiveAt: '2026-10-05T00:00:00.000Z',
      },
      {
        text: 'Synthetic earlier sibling',
        transcriptId: 'transcript-a',
        effectiveAt: '2026-10-05T00:00:00.000Z',
      },
      {
        text: 'Synthetic separate older note',
        effectiveAt: '2026-10-01T00:00:00.000Z',
      },
    ],
    included: ['Synthetic earlier sibling', 'Synthetic following sibling'],
    excluded: ['Synthetic third sibling', 'Synthetic separate older note'],
  },
];

/** The overview caps its transcript topic at two. Equal-time IDs are the
 * stable order before that cap, not an extra source or a clinical ranking. */
test.each(cases)(
  'Health Record Summary transcript projection preserves $name before freshness admission',
  async ({ rows, included, excluded }) => {
    await withCanonicalTranscriptEvidence(
      rows,
      async ({ createAiFeatureServices }) => {
        // Jest's isolated VM does not load native dynamic imports. Use the
        // same production opener from this registry, not a local-data double.
        const { openAiFeatureLocalData } =
          require('../localData') as typeof import('../localData');
        const overview =
          require('../healthOverviewEvidence') as typeof import('../healthOverviewEvidence');
        // Observe the real tool output before the unchanged freshness gate.
        // A saved audio-time locator is not yet admitted inside a grouped
        // overview reference, so the stock workflow must not send this batch.
        const project = jest.spyOn(overview, 'healthOverviewEvidence');
        try {
          const { requests, outcome } = await runTranscriptToolFlow({
            createServices: createAiFeatureServices,
            summary: true,
            overrides: { loadLocalData: openAiFeatureLocalData },
            query: { query: 'current health records', view: 'health_overview' },
          });
          expect(project).toHaveBeenCalledTimes(1);
          const projected = project.mock.results[0];
          if (projected?.type !== 'return')
            throw new Error('Expected the real overview projection.');
          const topicItem = projected.value.items.find(item =>
            item.content.startsWith('health_overview: {"topic":"transcripts"'),
          );
          expect(topicItem).toBeDefined();
          const content = topicItem!.content;
          const topic = JSON.parse(content.slice('health_overview: '.length));
          expect(
            topic.records.map((record: { text: string }) => record.text),
          ).toEqual(included);
          for (const label of excluded) expect(content).not.toContain(label);
          expect(content).not.toContain('transcript-a:r1');
          expect(requests).toHaveLength(1);
          expect(outcome).toMatchObject({
            status: 'workflow',
            result: { status: 'stale_evidence' },
          });
        } finally {
          project.mockRestore();
        }
      },
    );
  },
);
