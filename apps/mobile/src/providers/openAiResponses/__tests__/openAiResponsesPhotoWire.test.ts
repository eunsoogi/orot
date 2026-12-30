import type { ApiHttpStreamPacket } from '../../apiKey/apiKeyProviderTypes';
import { cleanJpeg } from '../../../diet/testSupport/mealMenuRecognitionTestSupport';
import {
  readResponsesPhoto,
  responsesPhotoRequest,
} from '../openAiResponsesPhotoWire';

const photos = [cleanJpeg(1), cleanJpeg(2)];
const request = responsesPhotoRequest(
  'synthetic-key',
  'ft:future-menu:synthetic:snapshot',
  '메뉴 이름만',
  photos,
)!;
const signal = new AbortController().signal;
const message = {
  type: 'message',
  role: 'assistant',
  status: 'completed',
  content: [{ type: 'output_text', text: '된장국' }],
};
function event(json: unknown): ApiHttpStreamPacket {
  return { type: 'lines', lines: ['data: ' + JSON.stringify(json), ''] };
}
async function* wire(packets: readonly ApiHttpStreamPacket[]) {
  yield* packets;
}

test('an opaque provider photo model sends one ordered Responses request without history, storage, tools or Decisions', () => {
  expect(request.url).toBe('https://api.openai.com/v1/responses');
  expect(request.headers).toMatchObject({
    Authorization: 'Bearer synthetic-key',
  });
  expect(JSON.parse(request.body!)).toEqual({
    model: 'ft:future-menu:synthetic:snapshot',
    store: false,
    stream: true,
    input: [
      {
        role: 'user',
        content: [
          { type: 'input_text', text: '메뉴 이름만' },
          ...photos.map(data => ({
            type: 'input_image',
            detail: 'auto',
            image_url: 'data:image/jpeg;base64,' + data,
          })),
        ],
      },
    ],
  });
  expect(
    responsesPhotoRequest('key', 'invalid model id', 'menu', photos),
  ).toBeNull();
  expect(
    responsesPhotoRequest('key', 'ft:future-menu:synthetic:snapshot', 'menu', [
      'https://example.test/image',
    ]),
  ).toBeNull();
});

test('an error reply is reported, and a connection that ended without one is not', async () => {
  const replied = async (...packets: ApiHttpStreamPacket[]) => {
    const onErrorReply = jest.fn();
    await readResponsesPhoto(
      () => wire(packets),
      request,
      signal,
      () => true,
      onErrorReply,
    ).catch(() => null);
    return onErrorReply.mock.calls.length;
  };
  const open = { type: 'open' } as const;
  expect(await replied({ type: 'httpError', status: 401, body: '' })).toBe(1);
  expect(await replied({ type: 'httpError', status: 503, body: '' })).toBe(1);
  expect(await replied(open, event({ type: 'response.failed' }))).toBe(1);
  expect(await replied({ type: 'failure' })).toBe(0);
  expect(await replied(open, { type: 'failure' })).toBe(0);
  expect(await replied(open, { type: 'end' })).toBe(0);
});

test('only the completed terminal message becomes menu text; incomplete, refusal, stale and tool output do not', async () => {
  const completed = (output: readonly unknown[], id = 'resp_synthetic') =>
    event({
      type: 'response.completed',
      response: { id, status: 'completed', output },
    });
  const open = { type: 'open' } as const;
  const read = (packets: ApiHttpStreamPacket[], current = () => true) =>
    readResponsesPhoto(() => wire(packets), request, signal, current);
  await expect(
    read([
      open,
      event({ type: 'response.output_text.delta', delta: 'uncommitted' }),
      completed([{ type: 'reasoning' }, message]),
      { type: 'end' },
    ]),
  ).resolves.toEqual('된장국');
  for (const rejected of [
    event({ type: 'response.incomplete' }),
    completed([
      { ...message, content: [{ type: 'refusal', refusal: 'refused' }] },
    ]),
    completed([{ ...message, type: 'function_call' }]),
    completed([message, message]),
    { type: 'end' } as const,
    { type: 'failure' } as const,
  ])
    await expect(read([open, rejected])).resolves.toBeNull();
  const created = event({
    type: 'response.created',
    response: { id: 'resp_synthetic' },
  });
  await expect(
    read([open, created, completed([message]), { type: 'end' }]),
  ).resolves.toBe('된장국');
  await expect(
    read([open, created, completed([message], 'resp_wrong'), { type: 'end' }]),
  ).resolves.toBeNull();
  await expect(
    read([open, completed([message]), created, { type: 'end' }]),
  ).resolves.toBeNull();
  let current = true;
  await expect(
    readResponsesPhoto(
      async function* () {
        yield open;
        current = false;
        yield completed([message]);
      },
      request,
      signal,
      () => current,
    ),
  ).resolves.toBeNull();
});

test.each([
  ['long final text', ['가'.repeat(12_001)]],
  [
    'many complete output parts',
    Array.from({ length: 129 }, (_, index) => '음식 ' + index),
  ],
] as const)(
  'preserves %s without an application output ceiling',
  async (_, parts) => {
    const terminal = event({
      type: 'response.completed',
      response: {
        id: 'resp_synthetic',
        status: 'completed',
        output: [
          {
            ...message,
            content: parts.map(text => ({ type: 'output_text', text })),
          },
        ],
      },
    });
    await expect(
      readResponsesPhoto(
        () => wire([{ type: 'open' }, terminal, { type: 'end' }]),
        request,
        signal,
        () => true,
      ),
    ).resolves.toEqual(parts.join('\n'));
  },
);

const incomplete = (id: string) =>
  event({
    type: 'response.incomplete',
    response: {
      id,
      status: 'incomplete',
      incomplete_details: { reason: 'max_output_tokens' },
    },
  });
const failed = (id: string) =>
  event({
    type: 'response.failed',
    response: {
      id,
      status: 'failed',
      error: { code: 'context_length_exceeded' },
    },
  });

test.each([
  [
    'matching incomplete',
    true,
    incomplete('resp_synthetic'),
    'output_length_limit',
  ],
  [
    'unadmitted incomplete',
    false,
    incomplete('resp_synthetic'),
    'provider_unavailable',
  ],
  [
    'foreign incomplete',
    true,
    incomplete('resp_foreign'),
    'provider_unavailable',
  ],
  ['matching failed', true, failed('resp_synthetic'), 'context_limit'],
  ['foreign failed', true, failed('resp_foreign'), 'provider_unavailable'],
] as const)(
  'rejects %s provider terminal without publishing partial text',
  async (_, admitted, terminal, code) => {
    const onError = jest.fn();
    const packets: ApiHttpStreamPacket[] = [
      { type: 'open' },
      ...(admitted
        ? [
            event({
              type: 'response.created',
              response: { id: 'resp_synthetic' },
            }),
          ]
        : []),
      event({
        type: 'response.output_text.delta',
        delta: 'private partial synthetic',
      }),
      terminal,
      { type: 'end' },
    ];
    await expect(
      readResponsesPhoto(
        () => wire(packets),
        request,
        signal,
        () => true,
        onError,
      ),
    ).resolves.toBeNull();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ code }));
    expect(JSON.stringify(onError.mock.calls)).not.toContain(
      'private partial synthetic',
    );
  },
);
