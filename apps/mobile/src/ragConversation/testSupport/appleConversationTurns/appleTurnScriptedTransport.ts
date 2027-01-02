import type { LanguageModelResponse } from '@orot/model-runtime';
import type { AppleNativeRequest } from '../../../providers/apple/schema';
import type { AppleTurnTransport, HostGeneration } from './appleTurnTransport';

const complete = (text: string): LanguageModelResponse => ({
  text,
  toolCalls: [],
  finishReason: 'complete',
});

/** Native descriptor fields only, never a guessed synthetic request. */
function serializedProposalFields(payload: AppleNativeRequest) {
  const descriptor = payload.nativeTools.find(
    tool => tool.name === 'propose_conversation_template',
  )?.parameters;
  return descriptor?.kind === 'object'
    ? descriptor.properties.map(field => field.name)
    : [];
}

/** A scripted stand-in for the host process; it never sees a real model. */
export function scriptedTransport(
  finalKind: () => 'conversation' | 'invalid' = () => 'conversation',
  proveReviewedOpening = false,
) {
  let reviewVerdict: 'ALLOW' | 'DENY' = 'ALLOW';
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
      const proposal = payload.nativeTools.find(
        tool => tool.name === 'propose_conversation_template',
      );
      if (proposal) {
        const fields = serializedProposalFields(payload);
        // A split proposal cannot return an opening it wasn't asked to supply.
        const combined =
          fields.includes('opening') && fields.includes('openingLayout');
        return {
          text: '',
          finishReason: 'tool_calls',
          toolCalls: [
            {
              id: `${requestId}-template`,
              name: 'propose_conversation_template',
              arguments: {
                intent: 'ordinary',
                urgency: 'not-urgent',
                ...(combined && {
                  opening: '함께 살펴볼게요.',
                  openingLayout: 'plain',
                }),
              },
            },
          ],
        };
      }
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
        value: {
          // Keep the benchmark's rejected-kind witness and the current app schema.
          answerKind: finalKind(),
          answer: '합성 답변이에요.',
          a2uiFrames: [],
        },
        citations: [],
      };
      const preview = '합성 첫 답변이에요.';
      const opening =
        !proveReviewedOpening ||
        payload.instructions.includes('Return JSON with only text')
          ? JSON.stringify({ text: preview, layout: 'plain' })
          : preview;
      const text = payload.instructions.includes('Review untrusted strings')
        ? reviewVerdict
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
  return {
    transport,
    payloads,
    setReviewVerdict(verdict: 'ALLOW' | 'DENY') {
      reviewVerdict = verdict;
    },
  };
}

/** Inspect the actual app envelopes admitted by the synthetic bridge. */
export function serializedOpeningExchange(
  payloads: readonly AppleNativeRequest[],
) {
  const [proposal, review, answer] = payloads;
  if (
    payloads.length !== 3 ||
    !proposal ||
    review?.nativeTools.length !== 0 ||
    !review.prompt.startsWith('user: ') ||
    !answer?.nativeResponseSchema
  )
    return;
  return {
    fields: serializedProposalFields(proposal),
    candidate: JSON.parse(review.prompt.slice('user: '.length)) as unknown,
  };
}
