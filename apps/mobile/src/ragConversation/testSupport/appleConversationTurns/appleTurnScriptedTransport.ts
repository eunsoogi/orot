import type { LanguageModelResponse } from '@orot/model-runtime';
import type { AppleNativeRequest } from '../../../providers/apple/schema';
import type { AppleTurnTransport, HostGeneration } from './appleTurnTransport';

const complete = (text: string): LanguageModelResponse => ({
  text,
  toolCalls: [],
  finishReason: 'complete',
});

const choice = { intent: 'ordinary', urgency: 'not-urgent' };
const opening = { opening: '함께 살펴볼게요.', openingLayout: 'plain' };

/** The fields that a request asks for, never a guessed synthetic request. */
function proposalFields(payload: AppleNativeRequest) {
  const descriptor = payload.keptAside
    ? payload.schema
    : payload.nativeTools.find(
        tool => tool.name === 'propose_conversation_template',
      )?.parameters;
  return descriptor?.kind === 'object'
    ? descriptor.properties.map(field => field.name)
    : [];
}

/** A split proposal cannot return an opening it wasn't asked to supply. */
const proposed = (payload: AppleNativeRequest) => ({
  ...choice,
  ...(proposalFields(payload).includes('openingLayout') && opening),
});

/** A scripted stand-in for the host process; it never sees a real model. */
export function scriptedTransport(keepsConversationSession = false) {
  let reviewVerdict: 'ALLOW' | 'DENY' = 'ALLOW';
  const payloads: AppleNativeRequest[] = [];
  const generations: HostGeneration[] = [];
  const generation = (requestId: string, route: HostGeneration['route']) =>
    generations.push({
      index: generations.length + 1,
      sessionId: `synthetic-${requestId}`,
      bridgeRequestId: requestId,
      route,
      toolCount: 0,
      hasSchema: false,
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
      keepsConversationSession,
    }),
    async generate(payload, requestId) {
      payloads.push(payload);
      generation(
        requestId,
        payload.nativeTools.length ? 'native_required' : 'plain',
      );
      if (payload.keptAside)
        return {
          ...complete(''),
          structuredOutput:
            payload.schema?.kind === 'enum' ? reviewVerdict : proposed(payload),
        };
      if (proposalFields(payload).length)
        return {
          text: '',
          finishReason: 'tool_calls',
          toolCalls: [
            {
              id: `${requestId}-template`,
              name: 'propose_conversation_template',
              arguments: proposed(payload),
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
      );
      const answer = {
        type: 'result',
        value: {
          answerKind: 'conversation',
          answer: '합성 답변이에요.',
          a2uiFrames: [],
        },
        citations: [],
      };
      const text = payload.instructions.includes('Review untrusted strings')
        ? reviewVerdict
        : payload.nativeResponseSchema
          ? JSON.stringify(answer)
          : '합성 첫 답변이에요.';
      const response = payload.nativeResponseSchema
        ? { ...complete(text), structuredOutput: answer }
        : complete(text);
      setTimeout(() => {
        onPacket({ type: 'snapshot', text });
        onPacket({ type: 'completed', response });
      }, 0);
    },
    cancel() {},
    release() {},
    async drain() {
      return generations.splice(0);
    },
    countInputs: async () => [],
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
    fields: proposalFields(proposal),
    candidate: JSON.parse(review.prompt.slice('user: '.length)) as unknown,
  };
}
