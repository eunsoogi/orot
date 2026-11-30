import type {
  LanguageModelProvider,
  LanguageModelStreamEvent,
  ProviderResult,
} from '@orot/model-runtime';
import { NativeStreamingChatModel } from '../src/langchain/streaming';
import { invokeProductionRequest } from '../src/langchain/production';

function event(value: LanguageModelStreamEvent): ProviderResult<LanguageModelStreamEvent> {
  return { ok: true, value };
}

function fixture(
  source: AsyncIterable<ProviderResult<LanguageModelStreamEvent>>,
): LanguageModelProvider {
  return {
    id: 'synthetic-provider',
    kind: 'language-model',
    displayName: 'Synthetic provider',
    capabilities: {
      inputTypes: ['text'],
      streaming: true,
      structuredOutput: false,
      toolCalling: false,
      requestControls: [],
    },
    generate: async () => ({
      ok: true,
      value: { text: '', toolCalls: [], finishReason: 'complete' },
    }),
    stream: () => source,
  };
}

async function consume(stream: AsyncIterable<unknown>): Promise<void> {
  for await (const chunk of stream) {
    expect(chunk).toBeDefined();
  }
}

describe('native chat streaming error boundaries', () => {
  it('classifies contradictory streamed tool calls without leaking a type error', async () => {
    const provider = fixture(
      (async function* () {
        yield event({
          type: 'tool_call',
          toolCall: { id: 'call-1', name: 'lookup', arguments: {} },
        });
        yield event({
          type: 'completed',
          response: { text: '', toolCalls: [], finishReason: 'complete' },
        });
      })(),
    );

    await expect(
      consume(await new NativeStreamingChatModel(provider, 'append-only').stream('Question')),
    ).rejects.toMatchObject({ code: 'internal_error' });
  });

  it.each(['malformed_response', 'provider_unavailable'] as const)(
    'keeps an unreadable terminal response distinct from a transport failure (%s)',
    async (code) => {
      const provider = fixture(
        (async function* () {
          yield event({ type: 'text_delta', text: 'Preview only' });
          if (code === 'malformed_response') {
            yield event({
              type: 'completed',
              response: {
                text: null as unknown as string,
                toolCalls: [],
                finishReason: 'complete',
              },
            });
          } else yield { ok: false, error: { code, message: '', retryable: true } };
        })(),
      );
      const display = jest.fn();
      await expect(
        invokeProductionRequest(
          provider,
          { messages: [{ role: 'user', content: 'Question' }] },
          undefined,
          true,
          display,
        ),
      ).rejects.toMatchObject({ code });
      expect(display).not.toHaveBeenCalled();
    },
  );

  it('sanitizes provider-thrown abort errors when the caller has not aborted', async () => {
    const provider = fixture(
      (async function* () {
        throw Object.assign(new Error('private provider diagnostic'), { name: 'AbortError' });
      })(),
    );

    const error = await consume(
      await new NativeStreamingChatModel(provider, 'append-only').stream('Question'),
    ).catch((failure: unknown) => failure);

    expect(error).toMatchObject({ name: 'AbortError' });
    expect((error as Error).message).not.toContain('private provider diagnostic');
  });
});
