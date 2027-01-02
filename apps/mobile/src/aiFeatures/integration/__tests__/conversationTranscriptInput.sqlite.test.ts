import { withCanonicalTranscriptEvidence } from '../testSupport/canonicalTranscriptEvidenceFixture';
import {
  recordTranscriptToolMessages,
  runTranscriptToolFlow,
} from '../testSupport/transcriptToolModelFixture';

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

test('Conversation carries a query-matched stored transcript into the next model request', async () => {
  await withCanonicalTranscriptEvidence(
    segments,
    async ({ createAiFeatureServices }) => {
      const { openAiFeatureLocalData } =
        require('../localData') as typeof import('../localData');
      const { passThroughRag } =
        require('../../../medicalDocuments/testSupport/syntheticCheckupDocument') as typeof import('../../../medicalDocuments/testSupport/syntheticCheckupDocument');
      const wire = await recordTranscriptToolMessages({
        createServices: createAiFeatureServices,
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

test.each([
  ['2026-10-09T00:00:00.000Z', '2026-10-05T00:00:00.000Z'],
  ['2026-10-05T00:00:00.000Z', '2026-10-09T00:00:00.000Z'],
] as const)(
  'Conversation sends ordered audio ranges %s, %s newest first',
  async (first, second) => {
    const a = 'Synthetic first transcript';
    const b = 'Synthetic second transcript';
    await withCanonicalTranscriptEvidence(
      [
        { text: a, effectiveAt: first },
        { text: b, effectiveAt: second },
      ],
      async ({ createAiFeatureServices }) => {
        const { openAiFeatureLocalData } =
          require('../localData') as typeof import('../localData');
        const { requests, transcriptReadAt } = await runTranscriptToolFlow({
          createServices: createAiFeatureServices,
          query: { query: 'headache', view: 'health_overview' },
          overrides: { loadLocalData: openAiFeatureLocalData },
        });
        expect(requests.length).toBeGreaterThan(transcriptReadAt + 1);
        const sent = JSON.stringify(requests[transcriptReadAt + 1]!.messages);
        const [newest, older] = first > second ? [a, b] : [b, a];
        expect(sent).toContain(newest);
        expect(sent).toContain(older);
        expect(sent.indexOf(newest)).toBeLessThan(sent.indexOf(older));
      },
    );
  },
);
