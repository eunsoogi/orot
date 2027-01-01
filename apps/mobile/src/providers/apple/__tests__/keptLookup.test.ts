import {
  afterFirstTurn,
  conversationRequest,
  failure,
  first,
  reply,
  second,
  type Exchange,
} from '../testSupport/keptConversationFixture';

// A kept session asks for evidence in a guided reply, never in an SDK tool call.
const call = { name: 'read_records', arguments: { query: 'x' } };
const lookup = {
  ...reply(''),
  structuredOutput: {
    type: 'lookup',
    tool: call.name,
    arguments: call.arguments,
  },
};
/** The same request again, with the evidence its lookup returned. */
function withEvidence(
  saved: readonly Exchange[],
  question: string,
  id: string,
) {
  const request = conversationRequest(saved, question);
  return {
    ...request,
    messages: [
      ...request.messages,
      { role: 'assistant' as const, content: '', toolCalls: [{ ...call, id }] },
      {
        role: 'tool' as const,
        toolCallId: id,
        result: { facts: ['synthetic evidence'] },
      },
    ],
  };
}

test('looks evidence up in the same session, which then forgets it', async () => {
  const kept = await afterFirstTurn();
  const response = await kept.send(
    conversationRequest([first], second.question),
    lookup,
  );
  expect(response).toMatchObject({
    finishReason: 'tool_calls',
    toolCalls: [call],
  });
  await kept.send(
    withEvidence([first], second.question, response.toolCalls[0]!.id),
    reply(second.answer),
  );
  await kept.send(
    conversationRequest([first, second], 'third question'),
    reply('third answer'),
  );
  expect(new Set(kept.sessions())).toEqual(new Set(['session-1']));
  expect(kept.wires[2]!.prompt).toContain('second question');
  expect(kept.wires[2]!.prompt).toContain('synthetic evidence');
  // No SDK call waits for this result; it is ordinary input here.
  expect(kept.wires[2]!.nativeToolResults).toEqual([]);
  // Raw evidence never outlives its turn.
  expect(kept.read(3)).not.toContain('synthetic evidence');
});

test('a third identical lookup asks again, and every tool stays offered', async () => {
  const kept = await afterFirstTurn();
  const request = conversationRequest([first], second.question);
  const calls = ['0', '1'].flatMap(id => [
    {
      role: 'assistant' as const,
      content: '',
      toolCalls: [{ ...call, id }],
    },
    { role: 'tool' as const, toolCallId: id, result: { facts: [] } },
  ]);
  await kept.send(request, lookup);
  const repeated = { ...request, messages: [...request.messages, ...calls] };
  const packets = await kept.stream(repeated, [], lookup, reply('no record'));
  expect(packets).toEqual([
    { type: 'completed', response: reply('no record') },
  ]);
  const offered = kept.wires.map(wire =>
    JSON.stringify(wire.nativeResponseSchema).includes(call.name),
  );
  expect(offered.slice(1)).toEqual([true, true, false]);
  expect(new Set(kept.sessions())).toEqual(new Set(['session-1']));
});

test.each([
  ['stopped', failure('APPLE_MODEL_CANCELLED')],
  ['refused', reply('no evidence')],
])('an answer the app %s can still look evidence up', async (_, outcome) => {
  const kept = await afterFirstTurn();
  const stopped = conversationRequest([first], second.question);
  await kept.send(stopped, outcome).catch(() => {});
  const response = await kept.send(
    {
      ...stopped,
      responseFormat: undefined,
      messages: [
        { role: 'system', content: 'Choose one tool.' },
        { role: 'user', content: second.question },
      ],
      tools: [stopped.tools![0]!, { ...stopped.tools![0]!, name: 'other' }],
      toolChoice: 'required',
    },
    lookup,
  );
  expect(response).toMatchObject({ toolCalls: [call] });
  await kept.send(
    withEvidence([first], second.question, response.toolCalls[0]!.id),
    reply(second.answer),
  );
  expect(new Set(kept.sessions())).toEqual(new Set(['session-1']));
});

test('a streamed lookup is never shown as answer text', async () => {
  const kept = await afterFirstTurn();
  const texts = [
    '{}',
    '{"type":"look"}',
    '{"type":"lookup","tool":"read_records"}',
  ];
  const shown = await kept.stream(
    conversationRequest([first], second.question),
    texts,
    lookup,
  );
  expect(shown).toMatchObject([
    { type: 'completed', response: { finishReason: 'tool_calls' } },
  ]);
  const answer = '{"type":"result","value":{"answerKind":"conversation"}}';
  expect(
    await kept.stream(
      withEvidence([first], second.question, 'call-1'),
      ['{"type":"res"}', answer],
      reply(second.answer),
    ),
  ).toMatchObject([{ type: 'snapshot', text: answer }, { type: 'completed' }]);
});

test('a lookup that reached the output limit is passed on unread', async () => {
  const kept = await afterFirstTurn();
  const request = conversationRequest([first], second.question, {
    maxOutputTokens: 8,
  });
  const response = { ...lookup, outputTokenCount: 8 };
  await expect(kept.send(request, response)).resolves.toBe(response);
  await expect(kept.stream(request, [], response)).resolves.toEqual([
    { type: 'completed', response },
  ]);
});

test('a separate session never waits for the call of a kept lookup', async () => {
  const kept = await afterFirstTurn();
  const { toolCalls } = await kept.send(
    conversationRequest([first], second.question),
    lookup,
  );
  const request = withEvidence([first], second.question, toolCalls[0]!.id);
  await kept.bridge.generate(request, 'separate');
  expect(kept.plain).toHaveBeenCalledWith(
    request,
    'separate',
    undefined,
    'repeat',
  );
});
