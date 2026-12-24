import { AppleFoundationModelsProvider } from '@orot/provider-apple';
import type { LanguageModelRequest } from '@orot/model-runtime';
import {
  createChatGPTPlanProvider,
  type ChatGPTPlanNativeBridge,
  type ChatGPTPlanNativeEvent,
  type ChatGPTPlanRequest,
} from '@orot/provider-openai';

/** The exact JS adapters receive a synthetic native protocol result; no model runs. */
export function syntheticTemplateTransport(
  route: 'apple' | 'pcc' | 'chatgpt',
  intent: string | (() => string),
  after: () => void,
  beforePlanReply?: () => Promise<void>,
  prepared?: Readonly<{
    opening: string;
    review: 'ALLOW' | 'DENY';
    finalText?: string;
    urgency?: 'urgent' | 'not-urgent';
    beforeVerdict?: () => Promise<void>;
  }>,
) {
  const verdict = () => ({
    id: 'synthetic-function',
    name: 'propose_conversation_template',
    arguments: {
      intent: typeof intent === 'function' ? intent() : intent,
      urgency: prepared?.urgency ?? 'not-urgent',
      ...(prepared
        ? { opening: prepared.opening, openingLayout: 'plain' }
        : {}),
    },
  });
  let finalCalls = 0;
  if (route === 'apple' || route === 'pcc') {
    const generate = jest.fn(
      async (request: LanguageModelRequest, _id: string) => {
        if (prepared?.finalText !== undefined && !request.tools?.length) {
          finalCalls++;
          return {
            text: prepared.finalText,
            finishReason: 'complete' as const,
            toolCalls: [],
          };
        }
        after();
        return {
          text: 'Never render this proposal prose.',
          finishReason: 'tool_calls' as const,
          toolCalls: [verdict()],
        };
      },
    );
    const review = jest.fn();
    const cancel = jest.fn();
    const bridge: ConstructorParameters<
      typeof AppleFoundationModelsProvider
    >[0] = {
      getAvailability: async () => ({ status: 'available' }),
      generate,
      async *stream(request) {
        if (!prepared || request.tools?.length)
          throw new Error('Unexpected routed review.');
        review(request);
        await prepared.beforeVerdict?.();
        yield {
          type: 'completed',
          response: {
            text: prepared.review,
            finishReason: 'complete',
            toolCalls: [],
          },
        };
      },
      cancel,
    };
    const provider = new AppleFoundationModelsProvider(
      bridge,
      route === 'pcc' ? 'private-cloud-compute' : 'on-device',
    );
    return {
      provider,
      bridge,
      calls: () => generate.mock.calls.length - finalCalls,
      reviews: () => review.mock.calls.length,
      assertRequest(question: string, expectedGuidance?: string, index = 0) {
        const [wire, id] = generate.mock.calls[index]!;
        expect(wire.toolChoice).toBe('required');
        expect(
          wire.messages.filter(message => message.role !== 'system'),
        ).toEqual([{ role: 'user', content: question }]);
        if (expectedGuidance)
          expect(
            wire.messages.find(message => message.role === 'system'),
          ).toMatchObject({
            content: expect.stringContaining(expectedGuidance),
          });
        expect(wire.tools).toHaveLength(1);
        expect(cancel).toHaveBeenCalledTimes(
          generate.mock.calls.length + review.mock.calls.length,
        );
        expect(cancel).toHaveBeenCalledWith(id);
      },
    };
  }
  let receive: (event: ChatGPTPlanNativeEvent) => void = () => {};
  const start = jest.fn(
    async (
      requestId: string,
      _account: string,
      _request: ChatGPTPlanRequest,
    ) => {
      if (beforePlanReply) await beforePlanReply();
      const first = _request.messages[0];
      if (
        prepared?.finalText !== undefined &&
        first &&
        'role' in first &&
        first.role === 'user' &&
        !_request.tools?.length
      ) {
        finalCalls++;
        receive({
          requestId,
          type: 'completed',
          text: prepared.finalText,
          toolCalls: [],
        });
        return;
      }
      if (prepared && !_request.tools?.length) {
        await prepared.beforeVerdict?.();
        receive({
          requestId,
          type: 'completed',
          text: prepared.review,
          toolCalls: [],
        });
        return;
      }
      const text = 'Never render this proposal prose.';
      receive({ requestId, type: 'text_delta', text });
      const call = verdict();
      receive({
        requestId,
        type: 'completed',
        text,
        toolCalls: [{ ...call, arguments: JSON.stringify(call.arguments) }],
      });
      after();
    },
  );
  const bridge: ChatGPTPlanNativeBridge = {
    listModels: async () => [],
    subscribe(callback) {
      receive = callback;
      return () => {};
    },
    startResponse: start,
    cancelResponse: jest.fn(),
  };
  const provider = createChatGPTPlanProvider({
    issuedClientID: 'synthetic',
    model: { slug: 'selected-model', displayName: 'Selected Model' },
    bridge,
  });
  return {
    provider,
    bridge,
    calls: () =>
      start.mock.calls.filter(([, , request]) => Boolean(request.tools?.length))
        .length,
    reviews: () =>
      start.mock.calls.filter(([, , request]) => !request.tools?.length)
        .length - finalCalls,
    assertRequest(question: string, expectedGuidance?: string, index = 0) {
      const [, account, wire] = start.mock.calls[index]!;
      expect(account).toBe('synthetic');
      expect(wire.model).toBe('selected-model');
      expect(wire.toolChoice).toBe('required');
      expect(
        wire.messages.filter(
          message => 'role' in message && message.role !== 'system',
        ),
      ).toEqual([{ role: 'user', content: question }]);
      if (expectedGuidance)
        expect(
          wire.messages.find(
            message => 'role' in message && message.role === 'system',
          ),
        ).toMatchObject({ content: expect.stringContaining(expectedGuidance) });
      expect(wire.tools).toHaveLength(1);
    },
  };
}
