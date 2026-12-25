import type { LanguageModelRequest } from '@orot/model-runtime';
import {
  conversationRequest,
  failure,
  keptConversation,
  reply,
} from '../testSupport/keptConversationFixture';

// Small requests of a turn, such as the template choice and the first reply.
const choice: LanguageModelRequest = {
  messages: [
    { role: 'system', content: 'Choose one synthetic view.' },
    { role: 'user', content: 'second question' },
  ],
  tools: [
    {
      name: 'choose_view',
      description: 'Choose the view.',
      inputSchema: {
        type: 'object',
        properties: { view: { type: 'string', enum: ['none', 'report'] } },
        required: ['view'],
        additionalProperties: false,
      },
    },
  ],
  toolChoice: 'required',
};
const saved = { question: 'first question', answer: 'first answer' };
const aside = { id: 'conversation-1', aside: true } as const;

async function answered() {
  const kept = keptConversation();
  await kept.open();
  await kept.send(conversationRequest([], saved.question), reply(saved.answer));
  return kept;
}
async function small(
  kept: ReturnType<typeof keptConversation>,
  output: Record<string, string> | string,
  request = choice,
  invocation: object = aside,
) {
  kept.script({ ...reply(''), structuredOutput: output });
  return kept.bridge.generate(request, 'small', undefined, undefined, {
    ...aside,
    ...invocation,
  });
}

test('the first turn asks beside the session, before one exists', async () => {
  const kept = keptConversation();
  await kept.open();
  await kept.bridge.generate(choice, 'small', undefined, undefined, aside);
  expect(kept.plain).toHaveBeenCalledTimes(1);
  expect(kept.wires).toHaveLength(0);
});

test('later turns ask in the kept session without conversation text', async () => {
  const kept = await answered();
  const response = await small(kept, { view: 'report' });
  expect(response).toMatchObject({
    finishReason: 'tool_calls',
    toolCalls: [{ name: 'choose_view', arguments: { view: 'report' } }],
  });
  expect(kept.sessions()).toEqual(['session-1', 'session-1']);
  expect(kept.read(1)).not.toContain(saved.answer);
  // It leaves the conversation able to continue.
  await kept.send(
    conversationRequest([saved], 'second question'),
    reply('second answer'),
  );
  expect(kept.sessions().at(-1)).toBe('session-1');
});

test('a rebuilt session reads known small instructions once', async () => {
  const kept = await answered();
  await small(kept, { view: 'none' });
  await kept.send(conversationRequest([], 'changed'), reply('changed answer'));
  await small(kept, { view: 'none' });
  expect(kept.wires[1]!.prompt).toContain('Choose one synthetic view.');
  expect(kept.wires[2]!.kept!.base).toContain('Choose one synthetic view.');
  expect(kept.wires[3]!.prompt).not.toContain('Choose one synthetic view.');
  expect(kept.wires[3]!.prompt).toContain('separate task 1');
});

test('a review can return only the replies its caller accepts', async () => {
  const kept = await answered();
  const review = { messages: choice.messages };
  const expected = { expectedReplies: ['ALLOW', 'DENY'] };
  const response = await small(kept, 'DENY', review, expected);
  expect(response).toMatchObject({ text: 'DENY', finishReason: 'complete' });
  // The reply alone, without an object around it, is the shortest output.
  expect(kept.wires[1]!.schema).toMatchObject({
    kind: 'enum',
    values: ['ALLOW', 'DENY'],
  });
  for (const other of ['MAYBE', { reply: 'ALLOW' }])
    await expect(small(kept, other, review, expected)).rejects.toMatchObject({
      code: 'GENERATION_FAILED',
    });
});

test('an answer continues the session after a late review was cancelled', async () => {
  const kept = await answered();
  kept.script(failure('APPLE_MODEL_CANCELLED'));
  await expect(
    kept.bridge.generate(
      { messages: choice.messages },
      'late-review',
      undefined,
      undefined,
      { ...aside, expectedReplies: ['ALLOW', 'DENY'] },
    ),
  ).rejects.toBeDefined();
  await kept.send(
    conversationRequest([saved], 'second question'),
    reply('second answer'),
  );
  expect(new Set(kept.sessions())).toEqual(new Set(['session-1']));
});
