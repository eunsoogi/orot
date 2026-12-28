import { mockResponsesConversationAccount } from '../testSupport/mockResponsesConversationAccount';
import type { ApiHttpStreamPacket } from '../../apiKey/apiKeyProviderTypes';
import { streamFrame } from '../../apiKey/testSupport/syntheticApiKeyStream';
import { createOpenAiResponsesConversationProvider } from '../openAiResponsesConversationAdapter';

const request = {
  messages: [{ role: 'user' as const, content: 'Synthetic question.' }],
};
const code = 'context_length_exceeded';
const context = {
  ok: false,
  error: { code: 'context_limit', retryable: false },
};

function fixture(packets: readonly ApiHttpStreamPacket[]) {
  mockResponsesConversationAccount();
  const transport = jest.fn(async function* () {
    yield* packets;
  });
  return {
    provider: createOpenAiResponsesConversationProvider(
      'synthetic-responses',
      7,
      transport,
    )!,
    transport,
  };
}

function httpError(status: number, error: unknown): ApiHttpStreamPacket {
  return { type: 'httpError', status, body: JSON.stringify({ error }) };
}

test.each([
  [400, { code }, 'context_limit'],
  [400, { message: 'context window exceeded' }, 'invalid_request'],
  [413, {}, 'invalid_request'],
  [429, { code: 'rate_limit_exceeded' }, 'rate_limited'],
] as const)(
  'maps only documented HTTP machine code (%i) to input size',
  async (status, error, expected) => {
    const f = fixture([httpError(status, error)]);
    await expect(f.provider.generate(request)).resolves.toMatchObject({
      ok: false,
      error: { code: expected },
    });
    expect(f.transport).toHaveBeenCalledTimes(1);
  },
);

test.each([
  { type: 'error', code, message: 'Synthetic private detail' },
  {
    type: 'response.failed',
    response: {
      id: 'synthetic-turn',
      status: 'failed',
      error: { code, message: 'Synthetic private detail' },
    },
  },
])(
  'retains explicit size failure at the real Responses stream boundary: $type',
  async terminal => {
    const f = fixture([
      { type: 'open' },
      streamFrame({
        type: 'response.created',
        response: { id: 'synthetic-turn' },
      }),
      streamFrame(terminal),
      { type: 'end' },
    ]);
    const result = await f.provider.generate(request);
    expect(result).toMatchObject(context);
    expect(JSON.stringify(result)).not.toContain('Synthetic private detail');
    expect(f.transport).toHaveBeenCalledTimes(1);
  },
);

test.each([
  { type: 'error', code: 'unknown_error', message: 'context window exceeded' },
  {
    type: 'response.failed',
    response: {
      id: 'synthetic-turn',
      status: 'failed',
      error: { code: 'unknown_error', message: 'context window exceeded' },
    },
  },
])(
  'unknown SSE machine error remains malformed despite size-like prose: $type',
  async terminal => {
    const f = fixture([
      { type: 'open' },
      streamFrame({
        type: 'response.created',
        response: { id: 'synthetic-turn' },
      }),
      streamFrame(terminal),
      { type: 'end' },
    ]);
    const result = await f.provider.generate(request);
    expect(result).toMatchObject({
      ok: false,
      error: { code: 'malformed_response' },
    });
    expect(f.transport).toHaveBeenCalledTimes(1);
  },
);

test.each([
  { id: 'other-turn', status: 'failed' },
  { id: 'synthetic-turn', status: 'completed' },
])(
  'does not accept a code from an invalid failed response identity: %j',
  async response => {
    const f = fixture([
      { type: 'open' },
      streamFrame({
        type: 'response.created',
        response: { id: 'synthetic-turn' },
      }),
      streamFrame({
        type: 'response.failed',
        response: { ...response, error: { code } },
      }),
      { type: 'end' },
    ]);
    await expect(f.provider.generate(request)).resolves.toMatchObject({
      ok: false,
      error: { code: 'malformed_response' },
    });
    expect(f.transport).toHaveBeenCalledTimes(1);
  },
);
