// Provider adapters and request parsing for the Health Record Summary
// generation harness. The same scripted model sits behind each adapter.
import type { JsonObject, LanguageModelRequest } from '@orot/model-runtime';
import { apple, selectionStore } from '../featureServiceFixtures';
import { requireSelectedAi, resolveSelectedAiProvider } from '../provider';
import { createChatGPTSelectionOptions } from '../../../providers/selection/options';

/** Guided providers receive `responseFormat`; JSON-prompt providers receive
 * the same schema as `responseSchema` inside an output-requirements message. */
export function responseSchema(
  request: LanguageModelRequest,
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

/** The same scripted model behind either provider adapter. */
export async function selectProvider(
  kind: 'on-device' | 'remote',
  generate: jest.Mock,
) {
  if (kind === 'on-device') {
    const provider = { ...apple.provider, generate, stream: undefined };
    return requireSelectedAi(
      await resolveSelectedAiProvider({
        selectionStore: selectionStore({
          providerId: provider.id,
          modelId: apple.modelId,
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
