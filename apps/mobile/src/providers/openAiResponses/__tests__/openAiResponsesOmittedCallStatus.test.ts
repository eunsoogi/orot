import { connectResponsesAccount } from '../testSupport/connectedResponsesAccount';
import type { LanguageModelExecutionOptions } from '@orot/model-runtime';
import { voiceSettingsStore } from '../../../voiceSettings/voiceSettingsStore';
import type { ApiHttpStreamPacket } from '../../apiKey/apiKeyProviderTypes';
import {
  streamFrame,
  streamRequest,
} from '../../apiKey/testSupport/syntheticApiKeyStream';
import { createOpenAiResponsesConversationProvider } from '../openAiResponsesConversationAdapter';
import {
  responsesCallItem,
  responsesItemDone,
  responsesOmittedStatusTurn,
  responsesTurn,
  withoutStatus,
} from '../testSupport/responsesToolTurn';

const turn = 'synthetic-turn';
const call = { id: 'call-1', name: 'read_records', arguments: { count: 2 } };
const item = responsesCallItem(call);
const omitted = withoutStatus(item);
const done = responsesItemDone(item);

connectResponsesAccount();

async function run(
  packets: readonly ApiHttpStreamPacket[],
  options?: LanguageModelExecutionOptions,
  catalogCurrent?: () => boolean,
  beforePacket?: (packet: ApiHttpStreamPacket) => void,
) {
  let dispatches = 0;
  const { revision } = await voiceSettingsStore.accountStatus();
  const provider = createOpenAiResponsesConversationProvider(
    'synthetic-responses',
    revision,
    async function* () {
      dispatches += 1;
      for (const packet of packets) {
        beforePacket?.(packet);
        yield packet;
      }
    },
    catalogCurrent,
  )!;
  const events = [];
  for await (const event of provider.stream!(streamRequest, options))
    events.push(event);
  return { events, dispatches };
}

const failed = (code: string) => [{ ok: false, error: { code } }];

it('admits one call when only the terminal item status is omitted', async () => {
  const { events, dispatches } = await run(
    responsesOmittedStatusTurn(turn, call),
  );
  expect(events).toMatchObject([
    { ok: true, value: { type: 'tool_call', toolCall: call } },
    {
      ok: true,
      value: {
        type: 'completed',
        response: { finishReason: 'tool_calls', toolCalls: [call] },
      },
    },
  ]);
  expect(dispatches).toBe(1);
});

it('matches the finished item by its output position after reasoning', async () => {
  const reasoning = { type: 'reasoning', id: 'reasoning-1', summary: [] };
  const { events } = await run(
    responsesTurn(
      turn,
      [reasoning, omitted],
      [responsesItemDone(reasoning), responsesItemDone(item, 1)],
    ),
  );
  expect(events).toMatchObject([
    { value: { type: 'tool_call', toolCall: call } },
    { value: { type: 'completed' } },
  ]);
});

const anonymous = { ...item, id: undefined };

it('uses the required call ID when neither copy has the optional item ID', async () => {
  const { events } = await run(
    responsesTurn(
      turn,
      [withoutStatus(anonymous)],
      [responsesItemDone(anonymous)],
    ),
  );
  expect(events).toMatchObject([
    { value: { type: 'tool_call', toolCall: call } },
    { value: { type: 'completed' } },
  ]);
});

const invalidJson = { ...item, arguments: '{"count":' };
const wrongSchema = { ...item, arguments: '{"count":"two"}' };
const ungranted = { ...item, name: 'invented_tool' };

it.each([
  ['explicit incomplete', { ...item, status: 'incomplete' }, [done]],
  ['explicit in progress', { ...item, status: 'in_progress' }, [done]],
  ['explicit unknown', { ...item, status: 'future_status' }, [done]],
  ['explicit null', { ...item, status: null }, [done]],
  ['no finished item', omitted, []],
  [
    'only an added item',
    omitted,
    [{ ...done, type: 'response.output_item.added' }],
  ],
  [
    'finished item without status',
    omitted,
    [responsesItemDone(withoutStatus(item))],
  ],
  [
    'finished item incomplete',
    omitted,
    [responsesItemDone({ ...item, status: 'incomplete' })],
  ],
  ['another position', omitted, [responsesItemDone(item, 1)]],
  ['no position', omitted, [{ type: done.type, item }]],
  ['another item ID', omitted, [responsesItemDone({ ...item, id: 'item-2' })]],
  ['unidentified item', omitted, [responsesItemDone(anonymous)]],
  [
    'another call ID',
    omitted,
    [responsesItemDone({ ...item, call_id: 'call-2' })],
  ],
  [
    'another tool',
    omitted,
    [responsesItemDone({ ...item, name: 'other_tool' })],
  ],
  [
    'another namespace',
    omitted,
    [responsesItemDone({ ...item, namespace: 'other' })],
  ],
  [
    'other arguments',
    omitted,
    [responsesItemDone({ ...item, arguments: '{"count":3}' })],
  ],
  [
    'reformatted arguments',
    omitted,
    [responsesItemDone({ ...item, arguments: '{ "count": 2 }' })],
  ],
  ['another item type', omitted, [responsesItemDone({ ...item, type: 'x' })]],
  ['a repeated position', omitted, [done, done]],
  [
    'a conflicting repeat of the call',
    omitted,
    [done, responsesItemDone({ ...item, arguments: '{"count":3}' }, 1)],
  ],
  [
    'matching malformed arguments',
    withoutStatus(invalidJson),
    [responsesItemDone(invalidJson)],
  ],
  [
    'matching arguments outside the schema',
    withoutStatus(wrongSchema),
    [responsesItemDone(wrongSchema)],
  ],
  [
    'a matching ungranted tool',
    withoutStatus(ungranted),
    [responsesItemDone(ungranted)],
  ],
])('rejects a call without repeating it: %s', async (_, output, finished) => {
  const { events, dispatches } = await run(
    responsesTurn(turn, [output], finished),
  );
  expect(events).toMatchObject(failed('malformed_response'));
  expect(dispatches).toBe(1);
});

it.each([
  ['missing', undefined, 'provider_unavailable'],
  ['foreign', 'foreign-turn', 'malformed_response'],
])('rejects a finished item with a %s terminal', async (_, id, code) => {
  const packets = responsesTurn(turn, [omitted], [done]);
  packets.splice(
    3,
    1,
    ...(id
      ? [
          streamFrame({
            type: 'response.completed',
            response: { id, status: 'completed', output: [omitted] },
          }),
        ]
      : []),
  );
  const { events, dispatches } = await run(packets);
  expect(events).toMatchObject(failed(code));
  expect(dispatches).toBe(1);
});

it('does not use an item that finished before its response was created', async () => {
  const [open, created, finished, ...rest] = responsesTurn(
    turn,
    [omitted],
    [done],
  );
  const { events } = await run([open!, finished!, created!, ...rest]);
  expect(events).toMatchObject(failed('malformed_response'));
});

it.each(['caller', 'account'] as const)(
  'releases no proven call after %s authorization ends mid-stream',
  async owner => {
    const abort = new AbortController();
    let current = true;
    const { events, dispatches } = await run(
      responsesOmittedStatusTurn(turn, call),
      { signal: abort.signal },
      () => current,
      packet => {
        if (packet.type !== 'end') return;
        if (owner === 'caller') abort.abort();
        else current = false;
      },
    );
    expect(events).toMatchObject(failed('provider_unavailable'));
    expect(dispatches).toBe(1);
  },
);

it('does not dispatch with a stale handoff authorization', async () => {
  const { events, dispatches } = await run(
    responsesOmittedStatusTurn(turn, call),
    {
      nativeHandoffFence: async () => ({
        current: () => false,
        dispose: jest.fn(),
      }),
    },
  );
  expect(events).toMatchObject([{ ok: false }]);
  expect(dispatches).toBe(0);
});
