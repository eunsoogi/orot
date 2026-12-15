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
  'Health Record Summary preserves $name through the authorized transcript tool',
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
        // Pin the real ordered projection and verify the unchanged freshness
        // gate admits these current grouped audio ranges to the next request.
        const project = jest.spyOn(overview, 'healthOverviewEvidence');
        try {
          const { requests, outcome, transcriptReadAt } =
            await runTranscriptToolFlow({
              createServices: createAiFeatureServices,
              summary: true,
              overrides: { loadLocalData: openAiFeatureLocalData },
              query: {
                query: 'current health records',
                view: 'health_overview',
              },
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
          expect(requests.length).toBeGreaterThan(transcriptReadAt + 1);
          const wire = JSON.stringify(requests[transcriptReadAt + 1]!.messages);
          for (const label of included) expect(wire).toContain(label);
          for (const label of excluded) expect(wire).not.toContain(label);
          expect(wire.indexOf(included[0]!)).toBeLessThan(
            wire.indexOf(included[1]!),
          );
          expect(outcome).toMatchObject({ status: 'workflow' });
          expect(outcome).not.toMatchObject({
            result: { status: 'stale_evidence' },
          });
        } finally {
          project.mockRestore();
        }
      },
    );
  },
);
