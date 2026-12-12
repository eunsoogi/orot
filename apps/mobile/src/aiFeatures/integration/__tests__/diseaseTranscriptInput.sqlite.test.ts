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

function toolCallingModel() {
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
            arguments: { query: 'headache' } as JsonObject,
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
