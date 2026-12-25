import {
  readTerminalGenerationLimit,
  type LanguageModelRequest,
  type LanguageModelStreamEvent,
  type ProviderResult,
} from '@orot/model-runtime';
import {
  AppleFoundationModelsProvider,
  type AppleNativeResponse,
  type AppleNativeStreamPacket,
} from '../src';
import { appleReplyWasCut } from '../src/replyCompleteness';
import { FakeNativeBridge } from './providerTestSupport';

const LIMIT = 1024;
const complete = {
  type: 'result',
  value: { answerKind: 'grounded', answer: 'Synthetic.' },
  citations: ['sample'],
};
const request: LanguageModelRequest = {
  messages: [{ role: 'user', content: 'Synthetic question.' }],
  responseFormat: {
    name: 'reply',
    schema: {
      anyOf: [
        {
          type: 'object',
          required: ['type', 'value', 'citations'],
          properties: {
            type: { type: 'string' },
            value: {
              type: 'object',
              required: ['answerKind', 'answer'],
              properties: {
                answerKind: { type: 'string' },
                answer: { type: 'string' },
                a2uiFrames: { type: 'array', items: { type: 'string' } },
              },
            },
            citations: { type: 'array', items: { type: 'string' } },
          },
        },
        {
          type: 'object',
          required: ['type', 'need'],
          properties: { type: { type: 'string' }, need: { type: 'string' } },
        },
      ],
    },
  },
};
const sent = { ...request, maxOutputTokens: LIMIT };
const reply = (output: object, outputTokenCount?: number): AppleNativeResponse => ({
  text: JSON.stringify(output),
  structuredOutput: output as never,
  toolCalls: [],
  finishReason: 'complete',
  ...(outputTokenCount !== undefined && { outputTokenCount }),
});
const withoutCitations = { type: complete.type, value: complete.value };

describe('whether the SDK cut a reply', () => {
  test.each([
    // The SDK called every one of these replies complete, with valid JSON.
    ['every field, four tokens over', complete, LIMIT + 4, true],
    ['every field, at the limit', complete, LIMIT, true],
    ['every field, one token below', complete, LIMIT - 1, false],
    ['the largest recorded answer', complete, 357, false],
    ['no citations, below the limit', withoutCitations, 357, false],
    // Before 27.0 the SDK reports no count.
    ['every field, no count', complete, undefined, false],
    ['no citations, no count', withoutCitations, undefined, true],
    ['no answer, no count', { ...complete, value: { answerKind: 'grounded' } }, undefined, true],
    ['no kind, no count', { ...complete, value: { answer: 'Synth' } }, undefined, true],
    ['no layout, no count', complete, undefined, false],
    ['another kind of reply, no count', { type: 'request_evidence', need: 'x' }, undefined, false],
  ])('%s', (_, output, count, cut) => {
    expect(appleReplyWasCut(sent, reply(output, count))).toBe(cut);
  });

  // A model with a window of 4,096 tokens gets a limit of 512.
  test.each([
    [642, false],
    [767, false],
    [768, true],
  ])('%s delivered characters without a count at a limit of 512 tokens', (length, cut) => {
    const text = '가'.repeat(length);
    const short = { ...sent, maxOutputTokens: 512 };
    expect(appleReplyWasCut(short, { ...reply(complete), text })).toBe(cut);
    // The SDK's own count decides wherever there is one.
    expect(appleReplyWasCut(short, { ...reply(complete, 511), text })).toBe(false);
  });

  test('a request without a limit has nothing to reach', () => {
    expect(appleReplyWasCut(request, reply(withoutCitations, 5000))).toBe(false);
  });
});

describe.each(['on-device', 'private-cloud-compute'] as const)('%s', (route) => {
  async function send(
    native: AppleNativeResponse,
    options: { replyOutputLimit?: number; repeated?: true },
    initial = request,
  ) {
    const bridge = new FakeNativeBridge();
    const calls: unknown[][] = [];
    const generate = jest.fn(async (...args: unknown[]) => {
      calls.push(args);
      return native;
    });
    async function* stream(...args: unknown[]): AsyncGenerator<AppleNativeStreamPacket> {
      calls.push(args);
      yield { type: 'completed', response: native };
    }
    const provider = new AppleFoundationModelsProvider(
      Object.assign(bridge, { generate, stream }) as never,
      route,
    );
    const generated = await provider.generate(initial, options);
    const events: LanguageModelStreamEvent[] = [];
    for await (const event of provider.stream(initial, { ...options, lookupAnswer: true }))
      if (event.ok) events.push(event.value);
    const last = events.at(-1);
    return {
      calls,
      responses: [
        generated.ok ? generated.value : undefined,
        last?.type === 'completed' ? last.response : undefined,
      ],
    };
  }

  test('sends the limit and marks a cut reply on both paths', async () => {
    const { calls, responses } = await send(reply(complete, LIMIT + 4), {
      replyOutputLimit: LIMIT,
    });
    for (const [wire] of calls) expect(wire).toMatchObject({ maxOutputTokens: LIMIT });
    for (const response of responses) {
      expect(response).toMatchObject({ finishReason: 'length_limit' });
      expect(response).not.toHaveProperty('outputTokenCount');
    }
  });

  test('keeps a smaller limit of the caller', async () => {
    const { calls } = await send(
      reply(complete, 10),
      { replyOutputLimit: LIMIT },
      { ...request, maxOutputTokens: 100 },
    );
    for (const [wire] of calls) expect(wire).toMatchObject({ maxOutputTokens: 100 });
  });

  test('a report without a reply limit keeps its request and response', async () => {
    const { calls, responses } = await send(reply(complete, 5000), {}, sent);
    for (const [wire] of calls) expect(wire).toBe(sent);
    for (const response of responses)
      expect(response).toEqual({ ...reply(complete), finishReason: 'complete' });
  });

  test('asks native for a repeat only when the reply is sent again', async () => {
    const first = await send(reply(complete, 10), { replyOutputLimit: LIMIT });
    const again = await send(reply(complete, 10), { replyOutputLimit: LIMIT, repeated: true });
    for (const args of first.calls) expect(args).not.toContain('repeat');
    for (const args of again.calls) expect(args[3]).toBe('repeat');
  });
});

describe.each(['generate', 'stream'] as const)(
  'a reply that the SDK calls incomplete (%s)',
  (path) => {
    test('is a cut reply without its text, also without a limit of the app', async () => {
      const native = new FakeNativeBridge();
      const error = { code: 'INCOMPLETE_REPLY', message: 'private' };
      native.generate = async () => {
        throw Object.assign(new Error(error.message), error);
      };
      native.stream = async function* () {
        yield { type: 'snapshot', text: '{"type":"result"' } as const;
        yield { type: 'error', ...error } as const;
      };
      const provider = new AppleFoundationModelsProvider(native);
      let last: ProviderResult<unknown> | undefined;
      if (path === 'generate') last = await provider.generate(request);
      else for await (const event of provider.stream(request)) last = event;
      expect(last).toMatchObject({ ok: false, error: { code: 'output_length_limit' } });
      if (last?.ok !== false) throw new Error('Expected a failure');
      expect(readTerminalGenerationLimit(last.error)).toBe('generation_length');
      expect(JSON.stringify(last)).not.toMatch(/private|result/u);
    });
  },
);
