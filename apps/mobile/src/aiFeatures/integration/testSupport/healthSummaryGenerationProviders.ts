// Provider adapters and request parsing for the Health Record Summary
// generation harness. The same scripted model sits behind each adapter.
import { selectedTextProvider } from '../../../providers/testSupport/selectedTextProvider';
import type { HealthSummaryGenerationInput } from './healthSummaryGenerationInput';
import type { JsonObject, LanguageModelRequest } from '@orot/model-runtime';
import { AppleFoundationModelsProvider } from '@orot/provider-apple';
import { FakeNativeBridge } from '../../../../../../packages/provider-apple/__tests__/providerTestSupport';
import { apple, selectionStore } from '../featureServiceFixtures';
import { requireSelectedAi, resolveSelectedAiProvider } from '../provider';
import { createChatGPTSelectionOptions } from '../../../providers/selection/options';

/** Guided providers receive `responseFormat`; JSON-prompt providers receive
 * the same schema as `responseSchema` inside an output-requirements message. */
export function responseSchema(
  request: Pick<LanguageModelRequest, 'messages' | 'responseFormat'>,
): JsonObject | undefined {
  if (request.responseFormat) return request.responseFormat.schema;
  for (const message of request.messages) {
    if (
      message.role !== 'user' ||
      typeof message.content !== 'string' ||
      !message.content.startsWith('{"outputRequirements"')
    )
      continue;
    return (JSON.parse(message.content) as { responseSchema?: JsonObject })
      .responseSchema;
  }
}

export function allowedCitations(request: LanguageModelRequest) {
  return request.messages.flatMap(message =>
    message.role === 'user' &&
    typeof message.content === 'string' &&
    message.content.startsWith('Allowed citation references (')
      ? (JSON.parse(message.content.split('\n').at(-1)!) as string[])
      : [],
  );
}

/** The same scripted model behind each provider adapter. */
export async function selectProvider(
  kind: NonNullable<HealthSummaryGenerationInput['provider']>,
  generate: jest.Mock,
  stockSelection?: boolean,
) {
  if (kind === 'test-only')
    return selectedTextProvider(
      {
        kind: 'language-model',
        id: 'synthetic-summary',
        displayName: 'Synthetic summary adapter',
        capabilities: {
          inputTypes: ['text'],
          processing: 'remote',
          streaming: false,
          structuredOutput: false,
          toolCalling: true,
        },
        generate,
      },
      true,
    );
  if (kind === 'on-device') {
    const bridge = new FakeNativeBridge();
    bridge.generate = async request => {
      const result = await generate(request);
      if (!result.ok) throw new Error('The synthetic native provider failed.');
      return result.value;
    };
    const provider = new AppleFoundationModelsProvider(bridge);
    // Keep the real generate adapter but use the scripted request/response path.
    Object.defineProperty(provider, 'stream', { value: undefined });
    return requireSelectedAi(
      await resolveSelectedAiProvider({
        ...(stockSelection
          ? {}
          : {
              selectionStore: selectionStore({
                providerId: provider.id,
                modelId: apple.modelId,
              }),
            }),
        loadAppleOption: async () => ({ ...apple, provider }),
      }),
    );
  }
  const [option] = createChatGPTSelectionOptions('synthetic-account', [
    { slug: 'synthetic-model', displayName: 'Synthetic model' },
  ]);
  const provider = { ...option!.provider, generate, stream: undefined };
  return {
    status: 'ready' as const,
    selection: { providerId: provider.id, modelId: option!.modelId },
    option: { ...option!, provider },
    provider,
    modelId: option!.modelId,
    recipient: option!.displayName,
    remoteProcessing: true,
  };
}
