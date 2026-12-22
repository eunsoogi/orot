import { mockResponsesConversationAccount } from '../testSupport/mockResponsesConversationAccount';
import { deferred } from '../../../../test-support/deferred';
import { voiceSettingsStore } from '../../../voiceSettings/voiceSettingsStore';
import type { ApiHttpStreamTransport } from '../../apiKey/apiKeyProviderTypes';
import {
  streamFrame,
  streamKey,
  streamRequest,
} from '../../apiKey/testSupport/syntheticApiKeyStream';
import { createOpenAiResponsesConversationProvider } from '../openAiResponsesConversationAdapter';

const responseId = 'synthetic-turn';
const answer = 'Synthetic answer';
const created = streamFrame({
  type: 'response.created',
  response: { id: responseId },
});
const delta = streamFrame({
  type: 'response.output_text.delta',
  delta: answer,
});
const completed = streamFrame({
  type: 'response.completed',
  response: {
    id: responseId,
    status: 'completed',
    output: [
      {
        type: 'message',
        role: 'assistant',
        status: 'completed',
        content: [{ type: 'output_text', text: answer }],
      },
    ],
  },
});

beforeEach(mockResponsesConversationAccount);

function create(
  transport: ApiHttpStreamTransport,
  catalogCurrent?: () => boolean,
) {
  return createOpenAiResponsesConversationProvider(
    'synthetic-responses',
    7,
    transport,
    catalogCurrent,
  )!;
}

it('forwards exactly one authorized handoff before headers or visible output', async () => {
  const trace: string[] = [];
  const requested = deferred<void>();
  const allow = deferred<void>();
  const entered = deferred<void>();
  const release = deferred<void>();
  const worker = create(async function* (_request, _signal, options) {
    trace.push('start');
    expect(options?.watchedAnswer).toBe(true);
    options?.onTransportDispatch?.();
    entered.resolve();
    await release.promise;
    yield { type: 'open' };
    yield created;
    yield delta;
    yield completed;
    yield { type: 'end' };
  });
  const pending = worker.generate(streamRequest, {
    callSignal: new AbortController().signal,
    nativeHandoffFence: async () => {
      requested.resolve();
      await allow.promise;
      return {
        current: () => true,
        dispose: () => trace.push('dispose'),
      };
    },
    onTransportDispatch: () => trace.push('handoff'),
    onResponseStarted: () => trace.push('output'),
  });
  await requested.promise;
  const beforeAuthorization = [...trace];
  allow.resolve();
  await entered.promise;
  const beforeOutput = [...trace];
  release.resolve();

  await expect(pending).resolves.toMatchObject({
    ok: true,
    value: { text: answer },
  });
  expect(beforeAuthorization).toEqual([]);
  expect(beforeOutput).toEqual(['start', 'handoff']);
  expect(trace).toEqual(['start', 'handoff', 'dispose', 'output']);
});

it('does not hand off after an API key account change while obtaining the key', async () => {
  const key = deferred<string>();
  const reading = deferred<void>();
  jest
    .mocked(voiceSettingsStore.responsesCredentials)
    .mockImplementation(() => {
      reading.resolve();
      return key.promise;
    });
  const transport = jest.fn<
    ReturnType<ApiHttpStreamTransport>,
    Parameters<ApiHttpStreamTransport>
  >();
  const report = jest.fn();
  const pending = create(transport).generate(streamRequest, {
    onTransportDispatch: report,
    onResponseStarted: report,
  });
  await reading.promise;
  jest.mocked(voiceSettingsStore.accountRevisionMatches).mockReturnValue(false);
  key.resolve(streamKey);

  await expect(pending).resolves.toMatchObject({ ok: false });
  expect(transport).not.toHaveBeenCalled();
  expect(report).not.toHaveBeenCalled();
});

it.each(['account', 'catalog'] as const)(
  'does not emit output after the %s retires between start and first packet',
  async retired => {
    const entered = deferred<void>();
    const release = deferred<void>();
    let catalogCurrent = true;
    const onTransportDispatch = jest.fn();
    const onResponseStarted = jest.fn();
    const worker = create(
      async function* (_request, _signal, options) {
        options?.onTransportDispatch?.();
        entered.resolve();
        await release.promise;
        yield { type: 'open' };
        yield created;
        yield delta;
        yield completed;
        yield { type: 'end' };
      },
      () => catalogCurrent,
    );
    const stream = worker.stream!(streamRequest, {
      onTransportDispatch,
      onResponseStarted,
    })[Symbol.asyncIterator]();
    const pending = stream.next();
    await entered.promise;
    if (retired === 'account')
      jest
        .mocked(voiceSettingsStore.accountRevisionMatches)
        .mockReturnValue(false);
    else catalogCurrent = false;
    release.resolve();

    await expect(pending).resolves.toMatchObject({ value: { ok: false } });
    await expect(stream.next()).resolves.toMatchObject({ done: true });
    expect(onTransportDispatch).toHaveBeenCalledTimes(1);
    expect(onResponseStarted).not.toHaveBeenCalled();
  },
);
