// #3377, #3391: an uploaded recording transcript reaches Disease Possibility's
// model input. Disease Possibility has no overview view, so the stored
// transcript must come back through the ordinary record search that the real
// run gives the model (featureServices.ts → toolsFor → readEvidenceCandidates).
// Only the model is synthetic: the real runner sends the model's tool call to
// the tool, and the tool's result goes back to the model. All rows are synthetic.
import { providerSuccess } from '@orot/model-runtime';
import type {
  JsonObject,
  LanguageModelProvider,
  LanguageModelRequest,
} from '@orot/model-runtime';
import { openLocalStorage } from '../../../storage/secureDatabase';
import { createAiFeatureServices } from '../featureServices';
import { apple, consent, selectionStore } from '../featureServiceFixtures';
import { transcriptDatabase } from '../testSupport/transcriptSqliteTestSupport';

// The real deletion guard rechecks the returned rows; only its native
// database-opening port is replaced with the test database.
jest.mock('../../../storage/secureDatabase', () => ({
  openLocalStorage: jest.fn(),
}));

const SPOKEN = 'Synthetic spoken headache note';

// The matching segment is the oldest. Without the model's query the newest
// segments fill the search page, so only the query brings it back.
const segments = [
  { text: SPOKEN, effectiveAt: '2026-10-01T00:00:00.000Z' },
  ...Array.from({ length: 9 }, (_, index) => ({
    text: `Synthetic walking note ${index + 1}`,
    effectiveAt: `2026-10-${String(index + 10)}T00:00:00.000Z`,
  })),
];

function toolCallingModel(view?: 'health_overview') {
  const requests: LanguageModelRequest[] = [];
  const generate = jest.fn(async (request: LanguageModelRequest) => {
    requests.push(request);
    if (requests.length === 1)
      return providerSuccess({
        text: '',
        finishReason: 'tool_calls' as const,
        toolCalls: [
          {
            id: 'call-1',
            name: 'local-personal-records',
            arguments: {
              query: 'headache',
              ...(view ? { view } : {}),
            } as JsonObject,
          },
        ],
      });
    return providerSuccess({
      text: JSON.stringify({ type: 'insufficient_evidence' }),
      toolCalls: [],
      finishReason: 'complete' as const,
    });
  });
  const provider: LanguageModelProvider = {
    ...apple.provider,
    capabilities: {
      ...apple.provider.capabilities,
      streaming: false,
      structuredOutput: false,
      toolCalling: true,
    },
    generate,
  };
  return { provider, requests };
}

test('a real Disease Possibility run sends its query and returns the stored transcript to the model', async () => {
  const { data, records, close } = await transcriptDatabase(segments);
  try {
    jest.mocked(openLocalStorage).mockResolvedValue(records);
    const model = toolCallingModel();
    const services = createAiFeatureServices(consent, {
      selectedAi: {
        selectionStore: selectionStore({
          providerId: apple.provider.id,
          modelId: apple.modelId,
        }),
        loadAppleOption: async () => ({ ...apple, provider: model.provider }),
      },
      loadLocalData: async () => data,
    });

    await services.generateDiseaseHypotheses();

    // The model was offered the record search, and its next request carries
    // the transcript that only the query could select.
    expect(model.requests[0]!.tools?.map(tool => tool.name)).toContain(
      'local-personal-records',
    );
    expect(model.requests.length).toBeGreaterThan(1);
    expect(JSON.stringify(model.requests[1]!.messages)).toContain(SPOKEN);
  } finally {
    close();
  }
});

test.each([
  ['2026-10-09T00:00:00.000Z', '2026-10-05T00:00:00.000Z', false],
  ['2026-10-05T00:00:00.000Z', '2026-10-09T00:00:00.000Z', false],
  ['2026-10-09T00:00:00.000Z', '2026-10-05T00:00:00.000Z', true],
] as const)(
  'the summary revalidates ordered audio ranges %s, %s (stale: %s)',
  async (first, second, stale) => {
    const a = 'Synthetic first transcript';
    const b = 'Synthetic second transcript';
    const { data, records, close } = await transcriptDatabase([
      { text: a, effectiveAt: first },
      { text: b, effectiveAt: second },
    ]);
    try {
      jest.mocked(openLocalStorage).mockResolvedValue(records);
      const sources = records.sourceRecords;
      if (!sources?.readDeletionGroup)
        throw new Error('Expected the exact imported source guard');
      const rejectStale = stale
        ? jest.spyOn(sources, 'readDeletionGroup').mockResolvedValue('rejected')
        : undefined;
      const model = toolCallingModel('health_overview');
      const services = createAiFeatureServices(consent, {
        selectedAi: {
          selectionStore: selectionStore({
            providerId: apple.provider.id,
            modelId: apple.modelId,
          }),
          loadAppleOption: async () => ({ ...apple, provider: model.provider }),
        },
        loadLocalData: async () => data,
      });
      const result = await services.summarizeSymptoms!();
      if (stale) {
        expect(rejectStale).toHaveBeenCalledWith(
          'recording',
          expect.arrayContaining(['transcript-0:r1', 'transcript-1:r1']),
          expect.any(AbortSignal),
        );
        expect(result).toMatchObject({
          status: 'workflow',
          result: { status: 'stale_evidence' },
        });
        expect(model.requests).toHaveLength(1);
        return;
      }

      expect(model.requests).toHaveLength(2);
      const sent = JSON.stringify(model.requests[1]!.messages);
      const [newest, older] = first > second ? [a, b] : [b, a];
      expect(sent).toContain(newest);
      expect(sent).toContain(older);
      expect(sent.indexOf(newest)).toBeLessThan(sent.indexOf(older));
    } finally {
      close();
    }
  },
);
