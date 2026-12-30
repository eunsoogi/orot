import { mockResponsesConversationAccount } from '../testSupport/mockResponsesConversationAccount';
import { readTerminalGenerationLimit } from '@orot/model-runtime';
import type { ApiHttpStreamPacket } from '../../apiKey/apiKeyProviderTypes';
import {
  streamFrame,
  streamRequest,
} from '../../apiKey/testSupport/syntheticApiKeyStream';
import { createOpenAiResponsesConversationProvider } from '../openAiResponsesConversationAdapter';
import {
  responsesCallItem,
  responsesCutTurn,
  responsesItemDone,
  responsesTurn,
  withoutStatus,
} from '../testSupport/responsesToolTurn';

const turn = 'synthetic-turn';
type WireItem = Readonly<Record<string, unknown>>;

function generate(
  output: readonly WireItem[],
  frames: readonly WireItem[] = [],
) {
  return generatePackets(responsesTurn(turn, output, frames));
}

function generatePackets(packets: readonly ApiHttpStreamPacket[]) {
  mockResponsesConversationAccount();
  const provider = createOpenAiResponsesConversationProvider(
    'synthetic-responses',
    7,
    async function* () {
      yield* packets;
    },
  )!;
  return provider.generate(streamRequest);
}

const message = (text: string, phase = 'final_answer') => ({
  type: 'message',
  role: 'assistant',
  status: 'completed',
  phase,
  content: [{ type: 'output_text', text }],
});
const long = 'A'.repeat(200_001);
const reasoning = Array.from({ length: 129 }, (_, index) => ({
  type: 'reasoning',
  id: `reasoning-${index}`,
  summary: [],
}));

it.each([false, true])(
  'retains a completed long answer with streamed deltas=%s',
  async streamed => {
    await expect(
      generate(
        [message(long)],
        streamed ? [{ type: 'response.output_text.delta', delta: long }] : [],
      ),
    ).resolves.toMatchObject({
      ok: true,
      value: { finishReason: 'complete', text: long },
    });
  },
);

it('retains every part of a completed assistant message', async () => {
  const parts = Array.from({ length: 129 }, (_, index) => ({
    type: 'output_text',
    text: `Part ${index}. `,
  }));
  await expect(
    generate([{ ...message(''), content: parts }]),
  ).resolves.toMatchObject({
    ok: true,
    value: {
      finishReason: 'complete',
      text: parts.map(part => part.text).join(''),
    },
  });
});

it('ignores preceding reasoning without rejecting a completed final answer by its item count', async () => {
  await expect(
    generate([...reasoning, message('Final answer.')]),
  ).resolves.toMatchObject({
    ok: true,
    value: { text: 'Final answer.' },
  });
});

it('does not let long discarded commentary prevent a completed final answer', async () => {
  await expect(
    generate([message(long, 'commentary'), message('Final answer.')]),
  ).resolves.toMatchObject({
    ok: true,
    value: { text: 'Final answer.' },
  });
});

const call = { id: 'call-1', name: 'read_records', arguments: { count: 2 } };
const item = responsesCallItem(call);
const prior = reasoning.map((value, index) => responsesItemDone(value, index));
const proof = responsesItemDone(item, reasoning.length);
const output = [...reasoning, withoutStatus(item)];

it('retains exact completed call proof after more than 128 unrelated completed items', async () => {
  await expect(generate(output, [...prior, proof])).resolves.toMatchObject({
    ok: true,
    value: { finishReason: 'tool_calls', toolCalls: [call] },
  });
});

it('still rejects duplicate or conflicting call proof after many completed items', async () => {
  await expect(
    generate(output, [...prior, proof, proof]),
  ).resolves.toMatchObject({
    ok: false,
    error: { code: 'malformed_response' },
  });
  await expect(
    generate(output, [
      ...prior,
      proof,
      responsesItemDone(
        { ...item, arguments: '{"count":3}' },
        reasoning.length + 1,
      ),
    ]),
  ).resolves.toMatchObject({
    ok: false,
    error: { code: 'malformed_response' },
  });
});

it('still rejects a typed refusal or malformed assistant message despite valid long content', async () => {
  await expect(
    generate([
      message(long),
      {
        ...message('', 'commentary'),
        content: [{ type: 'refusal', refusal: 'Synthetic refusal' }],
      },
    ]),
  ).resolves.toMatchObject({
    ok: false,
    error: { code: 'safety_refusal' },
  });
  await expect(
    generate([{ ...message(long), status: 'in_progress' }]),
  ).resolves.toMatchObject({
    ok: false,
    error: { code: 'malformed_response' },
  });
});

it('keeps actual provider output termination after a long stream, without exposing partial text as complete', async () => {
  const result = await generatePackets(responsesCutTurn(turn, long));
  expect(result).toMatchObject({
    ok: false,
    error: { code: 'malformed_response' },
  });
  if (!result.ok)
    expect(readTerminalGenerationLimit(result.error)).toBe('generation_length');
});

it.each([
  ['foreign-turn', 'malformed_response'],
  [turn, 'context_limit'],
])(
  'preserves exact context terminal lineage after long text: %s',
  async (id, code) => {
    const packets = responsesCutTurn(turn, long);
    packets.splice(
      -2,
      1,
      streamFrame({
        type: 'response.failed',
        response: {
          id,
          status: 'failed',
          error: { code: 'context_length_exceeded' },
        },
      }),
    );
    await expect(generatePackets(packets)).resolves.toMatchObject({
      ok: false,
      error: { code },
    });
  },
);
