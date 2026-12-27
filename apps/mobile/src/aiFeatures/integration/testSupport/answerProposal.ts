import type { SelectedAiResolution } from '../provider';
import type { LanguageModelProvider } from '@orot/model-runtime';
import {
  providerSuccess,
  type LanguageModelRequest,
} from '@orot/model-runtime';
export function answerProposal({
  toolId,
  originalAnswer,
  sourceId,
  sessionId,
  currentId,
  target,
}: {
  toolId: string;
  originalAnswer: string;
  sourceId: string;
  sessionId: string;
  currentId: string;
  target: { target: string };
}) {
  return jest.fn(async (request: LanguageModelRequest) => {
    expect(
      request.tools?.find(tool => tool.name === toolId)?.inputSchema,
    ).toEqual({
      type: 'object',
      properties: {
        target: { type: 'string', enum: ['previous_completed_answer'] },
      },
      required: ['target'],
      additionalProperties: false,
    });
    for (const unavailable of [originalAnswer, sourceId, sessionId, currentId])
      expect(JSON.stringify(request)).not.toContain(unavailable);
    return providerSuccess({
      text: 'Untrusted faux receipt.',
      finishReason: 'tool_calls' as const,
      toolCalls: [{ id: 'proposal', name: toolId, arguments: target }],
    });
  });
}

export function answerSelection(
  providerId: string,
  modelId: string,
  generate: ReturnType<typeof answerProposal>,
) {
  const provider: LanguageModelProvider = {
    id: providerId,
    kind: 'language-model',
    displayName: 'Synthetic selected provider',
    capabilities: {
      streaming: false,
      toolCalling: true,
      structuredOutput: false,
      inputTypes: ['text'],
    },
    generate,
  };
  return {
    status: 'ready',
    selection: { providerId, modelId },
    provider,
    modelId,
    recipient: 'synthetic-selected-recipient',
    remoteProcessing: true,
  } as Extract<SelectedAiResolution, { status: 'ready' }>;
}
