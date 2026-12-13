import { providerSuccess } from '@orot/model-runtime';
import type {
  JsonObject,
  LanguageModelProvider,
  LanguageModelRequest,
} from '@orot/model-runtime';
import { apple, consent, selectionStore } from '../featureServiceFixtures';
import type {
  createAiFeatureServices,
  AiFeatureServiceDependencies,
} from '../featureServices';

/** The synthetic provider asks the real workflow for its advertised record
 * tool. Recording outgoing messages proves the selected rows crossed it. */
export async function recordTranscriptToolMessages(input: {
  createServices: typeof createAiFeatureServices;
  summary: boolean;
  query: JsonObject;
  overrides?: AiFeatureServiceDependencies;
}) {
  const requests: LanguageModelRequest[] = [];
  const generate: LanguageModelProvider['generate'] = async request => {
    requests.push(request);
    return requests.length === 1
      ? providerSuccess({
          text: '',
          finishReason: 'tool_calls',
          toolCalls: [
            {
              id: 'record-search',
              name: 'local-personal-records',
              arguments: input.query,
            },
          ],
        })
      : providerSuccess({
          text: JSON.stringify({ type: 'insufficient_evidence' }),
          toolCalls: [],
          finishReason: 'complete',
        });
  };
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
  const services = input.createServices(consent, {
    ...input.overrides,
    selectedAi: {
      selectionStore: selectionStore({
        providerId: provider.id,
        modelId: apple.modelId,
      }),
      loadAppleOption: async () => ({ ...apple, provider }),
    },
  });
  if (input.summary) {
    if (!services.summarizeSymptoms)
      throw new Error('Health Record Summary entry point is unavailable.');
    await services.summarizeSymptoms();
  } else await services.generateDiseaseHypotheses();
  expect(requests[0]?.tools?.map(tool => tool.name)).toContain(
    'local-personal-records',
  );
  expect(requests.length).toBeGreaterThan(1);
  return JSON.stringify(requests[1]?.messages);
}
