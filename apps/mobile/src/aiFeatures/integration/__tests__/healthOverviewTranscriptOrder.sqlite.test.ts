import { withCanonicalTranscriptEvidence } from '../testSupport/canonicalTranscriptEvidenceFixture';
import { recordTranscriptToolMessages } from '../testSupport/transcriptToolModelFixture';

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
  'Health Record Summary transcript topic preserves $name',
  async ({ rows, included, excluded }) => {
    await withCanonicalTranscriptEvidence(
      rows,
      async ({ createAiFeatureServices }) => {
        // Jest's isolated VM does not load native dynamic imports. Use the
        // same production opener from this registry, not a local-data double.
        const { openAiFeatureLocalData } =
          require('../localData') as typeof import('../localData');
        const wire = await recordTranscriptToolMessages({
          createServices: createAiFeatureServices,
          summary: true,
          overrides: { loadLocalData: openAiFeatureLocalData },
          query: { query: 'current health records', view: 'health_overview' },
        });
        expect(wire).toContain('health_overview:');
        expect(wire).toContain(included[0]);
        expect(wire).toContain(included[1]);
        expect(wire.indexOf(included[0]!)).toBeLessThan(
          wire.indexOf(included[1]!),
        );
        for (const label of excluded) expect(wire).not.toContain(label);
        expect(wire).not.toContain('transcript-a:r1');
      },
    );
  },
);
