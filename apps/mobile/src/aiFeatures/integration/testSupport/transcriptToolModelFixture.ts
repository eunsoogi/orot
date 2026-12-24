import { providerSuccess } from '@orot/model-runtime';
import type {
  JsonObject,
  LanguageModelProvider,
  LanguageModelRequest,
} from '@orot/model-runtime';
import { apple, consent, selectionStore } from './featureServiceFixtures';
import type {
  createAiFeatureServices,
  AiFeatureServiceDependencies,
  AiFeatureServices,
} from '../featureServices';

/** The synthetic provider asks the real workflow for its advertised record
 * tool. Recording outgoing messages proves the selected rows crossed it. */
export async function runTranscriptToolFlow(input: {
  createServices: typeof createAiFeatureServices;
  query: JsonObject;
  overrides?: AiFeatureServiceDependencies;
  /** Selects an external model instead of the on-device one. */
  remote?: true;
  /** The person did not agree, so no request may reach the provider. */
  denied?: true;
  /** The feature that asks: Disease Possibility unless given. */
  ask?: (services: AiFeatureServices) => Promise<unknown>;
}) {
  const requests: LanguageModelRequest[] = [];
  let transcriptReadAt = -1;
  const generate: LanguageModelProvider['generate'] = async request => {
    requests.push(request);
    const first = request.messages[0];
    const scout =
      first?.role === 'system' &&
      typeof first.content === 'string' &&
      first.content.startsWith('Pick one available read');
    if (scout) {
      expect(request.tools ?? []).toEqual([]);
      return providerSuccess({
        text: JSON.stringify(
          transcriptReadAt < 0
            ? { tool: 'local-personal-records' }
            : { decision: 'ready_to_finalize' },
        ),
        toolCalls: [],
        finishReason: 'complete',
      });
    }
    if (transcriptReadAt < 0) {
      expect(request.tools?.map(tool => tool.name)).toContain(
        'local-personal-records',
      );
      if (requests.length > 1) {
        expect(request.tools?.map(tool => tool.name)).toEqual([
          'local-personal-records',
        ]);
        expect(request.toolChoice).toBe('required');
      }
      transcriptReadAt = requests.length - 1;
      return providerSuccess({
        text: '',
        finishReason: 'tool_calls',
        toolCalls: [
          {
            id: 'record-search',
            name: 'local-personal-records',
            arguments: input.query,
          },
        ],
      });
    }
    return providerSuccess({
      text: JSON.stringify({ type: 'insufficient_evidence' }),
      toolCalls: [],
      finishReason: 'complete',
    });
  };
  const provider: LanguageModelProvider = {
    ...apple.provider,
    ...(input.remote && { id: 'synthetic-external-ai' }),
    capabilities: {
      ...apple.provider.capabilities,
      streaming: false,
      structuredOutput: false,
      toolCalling: true,
    },
    generate,
  };
  const port = input.denied
    ? { authorize: async () => 'renewal_required' as const }
    : consent;
  const services = input.createServices(port, {
    ...input.overrides,
    selectedAi: {
      selectionStore: selectionStore({
        providerId: provider.id,
        modelId: apple.modelId,
      }),
      loadAppleOption: async () => ({
        ...apple,
        provider,
        ...(input.remote && {
          privacyBoundary: 'selected-context-remote' as const,
          contextWindowTokens: 128_000,
        }),
      }),
    },
  });
  if (input.ask) {
    await input.ask(services);
    return { requests, transcriptReadAt };
  }
  const outcome = await services.generateDiseaseHypotheses();
  if (transcriptReadAt < 0 && !input.denied) {
    expect({
      dispatched: false,
      providerRequests: requests.length,
      status: outcome.status,
      ...(outcome.status === 'workflow'
        ? { result: outcome.result.status }
        : {}),
    }).toEqual({ dispatched: true });
  }
  return { requests, outcome, transcriptReadAt };
}

export async function recordTranscriptToolMessages(
  input: Parameters<typeof runTranscriptToolFlow>[0],
) {
  const { requests, transcriptReadAt } = await runTranscriptToolFlow(input);
  expect(requests.length).toBeGreaterThan(transcriptReadAt + 1);
  return JSON.stringify(requests[transcriptReadAt + 1]?.messages);
}
