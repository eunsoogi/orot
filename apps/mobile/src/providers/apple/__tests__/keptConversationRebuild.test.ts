import {
  afterFirstTurn,
  conversationRequest,
  failure,
  first,
  reply,
  second,
  keptConversation,
} from '../testSupport/keptConversationFixture';

// One test for each case where the session and the saved conversation can differ.
describe('rebuilds from the saved conversation', () => {
  test('after an app restart', async () => {
    const restarted = keptConversation();
    await restarted.open();
    await restarted.send(
      conversationRequest([first, second], 'third question'),
      reply('third answer'),
    );
    const [wire] = restarted.wires;
    expect(wire!.kept!.session).toBe('session-1');
    expect(wire!.kept!.history).toEqual([
      JSON.stringify(first),
      JSON.stringify(second),
    ]);
  });

  test('after an answer that failed validation and was not saved', async () => {
    const kept = await afterFirstTurn();
    await kept.send(
      conversationRequest([first], second.question),
      reply('rejected answer'),
    );
    await kept.send(
      conversationRequest([first], 'third question'),
      reply('third answer'),
    );
    expect(kept.sessions()).toEqual(['session-1', 'session-1', 'session-2']);
    expect(kept.read(2)).not.toContain('rejected answer');
  });

  test('after an answer that was corrected before it was saved', async () => {
    const kept = await afterFirstTurn();
    await kept.send(
      conversationRequest([first], second.question),
      reply('uncorrected answer'),
    );
    await kept.send(
      conversationRequest([first, second], 'third question'),
      reply('third answer'),
    );
    expect(kept.sessions()).toEqual(['session-1', 'session-1', 'session-2']);
    expect(kept.wires[2]!.kept!.history).toContain(JSON.stringify(second));
    expect(kept.read(2)).not.toContain('uncorrected answer');
  });

  test('after a correction request, which runs in a separate session', async () => {
    const kept = await afterFirstTurn();
    await kept.bridge.generate(
      conversationRequest([first], second.question, {
        conversationPrefix: undefined,
      }),
      'request',
      undefined,
      undefined,
      { id: 'conversation-1' },
    );
    expect(kept.plain).toHaveBeenCalledTimes(1);
    expect(kept.release).toHaveBeenCalled();
    await kept.send(
      conversationRequest([first], 'third question'),
      reply('third answer'),
    );
    expect(kept.sessions()).toEqual(['session-1', 'session-2']);
  });

  test('after Stop', async () => {
    const kept = await afterFirstTurn();
    await expect(
      kept.send(
        conversationRequest([first], 'stopped question'),
        failure('APPLE_MODEL_CANCELLED'),
      ),
    ).rejects.toMatchObject({ code: 'APPLE_MODEL_CANCELLED' });
    await kept.send(
      conversationRequest([first], 'third question'),
      reply('third answer'),
    );
    expect(kept.sessions()).toEqual(['session-1', 'session-1', 'session-2']);
    expect(kept.read(2)).not.toContain('stopped question');
  });

  test('after a deleted turn, without its text', async () => {
    const kept = await afterFirstTurn();
    await kept.send(
      conversationRequest([first], second.question),
      reply(second.answer),
    );
    await kept.send(
      conversationRequest([second], 'third question'),
      reply('third answer'),
    );
    expect(kept.sessions()).toEqual(['session-1', 'session-1', 'session-2']);
    expect(kept.read(2)).not.toContain(first.question);
    expect(kept.read(2)).not.toContain(first.answer);
  });

  test('after a turn that another model answered', async () => {
    const kept = await afterFirstTurn();
    await kept.send(
      conversationRequest([first, second], 'third question'),
      reply('third answer'),
    );
    expect(kept.sessions()).toEqual(['session-1', 'session-2']);
  });

  test.each([
    ['instructions', { instructions: 'Other synthetic instructions.' }],
    ['tools', { tools: [] }],
  ])('after a setting changed the %s', async (_, change) => {
    const kept = await afterFirstTurn();
    await kept.send(
      conversationRequest([first], second.question, change),
      reply(second.answer),
    );
    expect(kept.sessions()).toEqual(['session-1', 'session-2']);
  });

  test('after a context-limit error', async () => {
    const kept = await afterFirstTurn();
    await expect(
      kept.send(
        conversationRequest([first], 'long question'),
        failure('CONTEXT_LIMIT_EXCEEDED'),
      ),
    ).rejects.toMatchObject({ code: 'CONTEXT_LIMIT_EXCEEDED' });
    await kept.send(
      conversationRequest([first], 'third question'),
      reply('third answer'),
    );
    expect(kept.sessions()).toEqual(['session-1', 'session-1', 'session-2']);
  });

  test('after a reply that the SDK reports as incomplete', async () => {
    const kept = await afterFirstTurn();
    const request = conversationRequest([first], second.question);
    await expect(
      kept.send(request, failure('INCOMPLETE_REPLY')),
    ).rejects.toMatchObject({ code: 'INCOMPLETE_REPLY' });
    await kept.repeat(request, reply(second.answer));
    expect(kept.sessions()).toEqual(['session-1', 'session-1', 'session-2']);
  });

  test('after evidence that needs the room of the tool declarations', async () => {
    const kept = await afterFirstTurn();
    const request = conversationRequest([first], second.question);
    const call = { id: '1', name: 'read_records', arguments: { query: 'x' } };
    const response = await kept.send(
      {
        ...request,
        messages: [
          ...request.messages,
          { role: 'assistant', content: '', toolCalls: [call] },
          { role: 'tool', toolCallId: '1', result: { facts: ['much'] } },
        ],
      },
      failure('CONTEXT_LIMIT_EXCEEDED'),
      reply(second.answer),
    );
    expect(response).toEqual(reply(second.answer));
    const smaller = kept.wires[2]!;
    expect(smaller.nativeTools).toEqual([]);
    expect(smaller.prompt).toContain('much');
    expect(smaller.kept!.history).toEqual([JSON.stringify(first)]);
    // The next turn may look things up again.
    await kept.send(
      conversationRequest([first, second], 'third question'),
      reply('third answer'),
    );
    expect(kept.wires[3]!.nativeTools).toHaveLength(1);
    expect(kept.sessions()[3]).toBe('session-4');
  });

  test('when a summary replaced the earliest turns', async () => {
    const kept = await afterFirstTurn();
    await kept.send(
      conversationRequest([first], second.question),
      reply(second.answer),
    );
    await kept.send(
      conversationRequest([second], 'third question', {
        summary: 'short summary',
      }),
      reply('third answer'),
    );
    expect(kept.sessions()).toEqual(['session-1', 'session-1', 'session-2']);
    expect(kept.wires[2]!.kept!.history).toEqual([
      '{"priorDialogueSummary":"short summary"}',
      JSON.stringify(second),
    ]);
  });
});
