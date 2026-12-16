import {
  providerFailure,
  providerSuccess,
  type LanguageModelProvider,
  type LanguageModelRequest,
  type ProviderErrorCode,
} from '@orot/model-runtime';
import { runMultiAgentWorkflow } from '../src';
import { boundedSearchFixture } from './multiAgent-standard-search-fixtures';

function run({
  codes = ['response_stalled'],
  stopAt = 0,
  stale = false,
  remote = false,
  watch = true,
  canWatch = true,
  limit = 4,
  illegalCall = false,
}: {
  codes?: ProviderErrorCode[];
  stopAt?: number;
  stale?: boolean;
  remote?: boolean;
  watch?: boolean;
  canWatch?: boolean;
  limit?: number;
  illegalCall?: boolean;
} = {}) {
  const flow = boundedSearchFixture(true);
  const { provider: base, task, execution } = flow.options;
  const watched: LanguageModelRequest[] = [];
  const control = new AbortController();
  const onProgress = jest.fn();
  let current = true;
  const provider: LanguageModelProvider = {
    ...base,
    capabilities: {
      ...base.capabilities,
      processing: remote ? 'remote' : 'on-device',
      streaming: true,
      structuredOutputStreaming: true,
      ...(canWatch ? { lookupAnswerWatchdog: true } : {}),
    },
    async *stream(request, options) {
      if (options?.watchLookupAnswer) {
        watched.push(request);
        if (watched.length === stopAt) control.abort();
        const code = codes[watched.length - 1];
        if (code) {
          if (stale) current = false;
          yield providerFailure({ code, message: 'private', retryable: false });
          return;
        }
        if (illegalCall) {
          const toolCall = {
            name: 'search_records',
            id: 'forbidden',
            arguments: { query: 'again' },
          };
          yield providerSuccess({ type: 'tool_call', toolCall });
          yield providerSuccess({
            type: 'completed',
            response: { text: '', toolCalls: [toolCall], finishReason: 'tool_calls' },
          });
          return;
        }
      }
      const result = await base.generate(request, options);
      if (!result.ok) throw new Error('Broken fixture');
      for (const toolCall of result.value.toolCalls)
        yield providerSuccess({ type: 'tool_call', toolCall });
      yield providerSuccess({ type: 'completed', response: result.value });
    },
  };
  const result = runMultiAgentWorkflow(
    {
      ...flow.options,
      provider,
      task: { ...task, nativeToolResultMode: 'evidence_references' },
      ...(watch ? { watchLookupAnswer: true } : {}),
      execution: {
        ...execution,
        remoteProcessing: remote,
        budget: { ...execution.budget, maxModelCalls: limit },
      },
      revalidateEvidence: async () => current,
    },
    { signal: control.signal, onProgress },
  );
  return { result, watched, onProgress, search: flow.search };
}

test('the fresh reply has the same evidence and no tools, callbacks or additional reads', async () => {
  const { result, watched, search, onProgress } = run();
  expect(await result).toMatchObject({
    status: 'result',
    checkpoint: { modelCalls: 3, toolCalls: 1 },
  });
  expect(search).toHaveBeenCalledTimes(1);
  expect(watched).toHaveLength(2);
  expect(watched[0]?.messages.at(-1)).toMatchObject({ role: 'tool', toolCallId: 'bounded-search' });
  expect(watched[1]?.messages).toEqual(watched[0]?.messages.slice(0, watched[1]?.messages.length));
  expect(watched[1]?.messages.some((m) => m.role === 'tool')).toBe(false);
  expect(watched[1]?.tools).toBeUndefined();
  expect(watched[1]?.toolChoice).toBeUndefined();
  expect(onProgress).toHaveBeenCalledWith({ type: 'model_started', phase: 'revised_response' });
});

test.each([2, 3, 6])(
  'the retry is bounded by the original budget of %i and never repeated',
  async (limit) => {
    const { result, watched, search } = run({
      limit,
      codes: ['response_stalled', 'response_stalled'],
    });
    expect(await result).toMatchObject({
      status: 'unavailable',
      providerErrorCode: 'response_stalled',
      checkpoint: { modelCalls: Math.min(3, limit) },
    });
    expect(watched).toHaveLength(Math.min(2, limit - 1));
    expect(search).toHaveBeenCalledTimes(1);
  },
);

test('a late request for another lookup cannot dispatch', async () => {
  const { result, watched, search } = run({ illegalCall: true });
  expect(await result).toMatchObject({
    status: 'unavailable',
    providerErrorCode: 'response_stalled',
  });
  expect(watched).toHaveLength(2);
  expect(search).toHaveBeenCalledTimes(1);
});

test.each([1, 2])('Stop during attempt %i prevents any successor', async (stopAt) => {
  const { result, watched, search } = run({ stopAt });
  expect(await result).toMatchObject({ status: 'cancelled' });
  expect(watched).toHaveLength(stopAt);
  expect(search).toHaveBeenCalledTimes(1);
});

test('a changed source cannot authorize a retry', async () => {
  const { result, watched } = run({ stale: true });
  expect(await result).toMatchObject({ status: 'stale_evidence' });
  expect(watched).toHaveLength(1);
});

test.each([
  'context_limit',
  'safety_refusal',
  'rate_limited',
  'provider_unavailable',
  'internal_error',
] as const)('a real %s failure is preserved', async (code) => {
  const { result, watched } = run({ codes: [code] });
  expect(await result).toMatchObject({ status: 'unavailable', providerErrorCode: code });
  expect(watched).toHaveLength(1);
});

test.each([{ remote: true }, { canWatch: false }, { watch: false }])(
  'unaffected route %p',
  async (settings) => {
    const { result, watched, search } = run(settings);
    expect(await result).toMatchObject({ status: 'result', checkpoint: { modelCalls: 2 } });
    expect(watched).toHaveLength(0);
    expect(search).toHaveBeenCalledTimes(1);
  },
);
