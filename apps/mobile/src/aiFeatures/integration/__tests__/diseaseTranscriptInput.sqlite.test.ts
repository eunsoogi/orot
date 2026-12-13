import { withCanonicalTranscriptEvidence } from '../testSupport/canonicalTranscriptEvidenceFixture';
import { recordTranscriptToolMessages } from '../testSupport/transcriptToolModelFixture';

const SPOKEN = 'Synthetic spoken headache note';

// The query must admit the oldest matching transcript ahead of unrelated
// recent segments. Only deterministic embedding/ranking replaces native E5.
const segments = [
  { text: SPOKEN, effectiveAt: '2026-10-01T00:00:00.000Z' },
  ...Array.from({ length: 9 }, (_, index) => ({
    text: `Synthetic walking note ${index + 1}`,
    effectiveAt: `2026-10-${String(index + 10)}T00:00:00.000Z`,
  })),
];

test('Disease Possibility carries a query-matched stored transcript into the next model request', async () => {
  await withCanonicalTranscriptEvidence(
    segments,
    async ({ createAiFeatureServices }) => {
      const { openAiFeatureLocalData } =
        require('../localData') as typeof import('../localData');
      const { passThroughRag } =
        require('../../../medicalDocuments/testSupport/syntheticCheckupDocument') as typeof import('../../../medicalDocuments/testSupport/syntheticCheckupDocument');
      const wire = await recordTranscriptToolMessages({
        createServices: createAiFeatureServices,
        summary: false,
        query: { query: 'headache' },
        overrides: {
          loadLocalData: async () => ({
            ...(await openAiFeatureLocalData()),
            rag: passThroughRag,
          }),
        },
      });
      expect(wire).toContain(SPOKEN);
    },
  );
});
