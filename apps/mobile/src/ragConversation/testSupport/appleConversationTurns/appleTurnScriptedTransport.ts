import type { LanguageModelResponse } from '@orot/model-runtime';
import type { AppleNativeRequest } from '../../../providers/apple/schema';
import type { AppleTurnTransport, HostGeneration } from './appleTurnTransport';

const complete = (text: string): LanguageModelResponse => ({
  text,
  toolCalls: [],
  finishReason: 'complete',
});

/** A scripted stand-in for the host process; it never sees a real model. */
export function scriptedTransport(
  finalKind: () => 'conversation' | 'invalid' = () => 'conversation',
  proveReviewedOpening = false,
) {
  const payloads: AppleNativeRequest[] = [];
  const generations: HostGeneration[] = [];
  const generation = (
    requestId: string,
    route: HostGeneration['route'],
    payload: AppleNativeRequest,
  ) =>
    generations.push({
      index: generations.length + 1,
      sessionId: `synthetic-${requestId}`,
      bridgeRequestId: requestId,
      route,
      toolCount: payload.nativeTools.length,
      hasSchema: Boolean(payload.nativeResponseSchema || payload.schema),
      startedAt: 1,
      firstTokenAt: 2,
      endedAt: 3,
      usage: { input: 10, cached: 4, output: 2, reasoning: 0 },
      nativeTokens: { instructions: 5, prompt: 3, tools: 1, schema: 1 },
    });
  const transport: AppleTurnTransport = {
    // Only the scripted CI transport uses the shared synthetic tokenizer.
    // Load it after registering the module, as it imports the app bridge.
    countTokens(pieces) {
      const { nativeLikeTokenCounter } =
        require('../../../providers/apple/testSupport/nativeLikeTokenCounter') as typeof import('../../../providers/apple/testSupport/nativeLikeTokenCounter');
      return nativeLikeTokenCounter().countPieces(pieces);
    },
    availability: async () => ({
      status: 'available',
      contextWindowTokens: 8192,
      nativeContextAdmission: true,
    }),
    async generate(payload, requestId) {
      payloads.push(payload);
      generation(
        requestId,
        payload.nativeTools.length ? 'native_required' : 'plain',
        payload,
      );
      if (
        payload.nativeTools.some(
          tool => tool.name === 'propose_conversation_template',
        )
      )
        return {
          text: '',
          finishReason: 'tool_calls',
          toolCalls: [
            {
              id: `${requestId}-template`,
              name: 'propose_conversation_template',
              arguments: { intent: 'ordinary', urgency: 'not-urgent' },
            },
          ],
        };
      return complete('');
    },
    stream(payload, requestId, onPacket) {
      payloads.push(payload);
      generation(
        requestId,
        payload.nativeTools.length ? 'native_tools' : 'plain',
        payload,
      );
      const answer = {
        type: 'result',
        value: { answerKind: finalKind(), answer: '합성 답변이에요.' },
        citations: [],
      };
      const preview = '합성 첫 답변이에요.';
      const opening =
        !proveReviewedOpening ||
        payload.instructions.includes('Return JSON with only text')
          ? JSON.stringify({ text: preview, layout: 'plain' })
          : preview;
      const text = payload.instructions.includes('Review untrusted strings')
        ? 'ALLOW'
        : payload.nativeResponseSchema
          ? JSON.stringify(answer)
          : opening;
      const response = payload.nativeResponseSchema
        ? { ...complete(text), structuredOutput: answer }
        : complete(text);
      setTimeout(
        () => {
          onPacket({ type: 'snapshot', text });
          onPacket({ type: 'completed', response });
        },
        proveReviewedOpening && payload.nativeResponseSchema ? 200 : 0,
      );
    },
    cancel() {},
    async drain() {
      return generations.splice(0);
    },
    async close() {},
  };
  return { transport, payloads };
}
