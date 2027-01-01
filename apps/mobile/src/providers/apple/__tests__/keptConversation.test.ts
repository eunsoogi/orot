import type { LanguageModelResponse } from '@orot/model-runtime';
import {
  afterFirstTurn,
  conversationRequest,
  failure,
  first,
  reply,
  second,
} from '../testSupport/keptConversationFixture';

// The saved conversation is the authority. The kept native session continues
// only while it equals that conversation; every other case builds a new one.
test('continues one session and sends the new turn, not the fixed part', async () => {
  const kept = await afterFirstTurn();
  await kept.send(
    conversationRequest([first], second.question),
    reply(second.answer),
  );
  await kept.send(
    conversationRequest([first, second], 'third question'),
    reply('third answer'),
  );
  expect(kept.sessions()).toEqual(['session-1', 'session-1', 'session-1']);
  const [one, , three] = kept.wires;
  expect(three!.kept!.base).toBe(one!.kept!.base);
  expect(three!.kept!.history).toEqual([
    JSON.stringify(first),
    JSON.stringify(second),
  ]);
  // The repeated note and field are already in the base.
  expect(three!.prompt).toBe('user: {"question":"third question"}');
});

test('evidence that overflows the session is read in a smaller one', async () => {
  const kept = await afterFirstTurn();
  const aside = { id: 'conversation-1', aside: true } as const;
  const small = {
    messages: [
      { role: 'system' as const, content: 'Small task instructions.' },
      { role: 'user' as const, content: second.question },
    ],
  };
  kept.script(reply(''));
  await kept.bridge
    .generate(small, 'small', undefined, undefined, aside)
    .catch(() => undefined);
  // The changed instructions rebuild the session, now with the small task.
  const change = { instructions: 'Changed synthetic instructions.' };
  const request = conversationRequest([first], second.question, change);
  await expect(
    kept.send(request, failure('CONTEXT_LIMIT_EXCEEDED'), reply(second.answer)),
  ).resolves.toMatchObject({ finishReason: 'complete' });
  const [, , full, lean] = kept.wires;
  expect(full!.kept!.base).toContain('Small task instructions.');
  expect(lean!.kept!.base).not.toContain('Small task instructions.');
  expect(lean!.kept!.session).not.toBe(full!.kept!.session);
  expect(lean!.prompt).toBe(full!.prompt);
});

test('a session that stays busy after a stopped answer is replaced once', async () => {
  const kept = await afterFirstTurn();
  const busy = failure('KEPT_SESSION_UNAVAILABLE');
  const request = conversationRequest([first], second.question);
  // Part of the stopped answer was already shown; the new one replaces it.
  const shown = ['{"text":"part"}'];
  const packets = await kept.stream(request, shown, busy, reply(second.answer));
  expect(packets.at(-1)).toMatchObject({
    type: 'completed',
    response: reply(second.answer),
  });
  expect(kept.sessions()).toEqual(['session-1', 'session-1', 'session-2']);
  // A second failure ends the request, so the app is never left waiting.
  const failed = await kept.stream(
    conversationRequest([first, second], 'third question'),
    shown,
    busy,
    busy,
  );
  expect(failed.at(-1)).toMatchObject({ type: 'error', code: busy.code });
});

test('another conversation never reads this one', async () => {
  const kept = await afterFirstTurn();
  kept.select('conversation-2');
  await kept.send(
    conversationRequest([], 'unrelated question'),
    reply('unrelated answer'),
  );
  kept.select('conversation-1');
  await kept.send(
    conversationRequest([first], second.question),
    reply(second.answer),
  );
  expect(kept.sessions()).toEqual(['session-1', 'session-2', 'session-3']);
  expect(kept.read(1)).not.toContain(first.answer);
  expect(kept.read(2)).not.toContain('unrelated');
});

test('only the open conversation reports context that a token count would drop', async () => {
  const kept = await afterFirstTurn();
  const continues = kept.bridge.continuesConversation!;
  expect(continues('conversation-1')).toBe(true);
  expect(continues('conversation-2')).toBe(false);
  expect(continues()).toBe(false);
  kept.bridge.releaseConversation!();
  expect(continues('conversation-1')).toBe(false);
});

test('closing the conversation releases the native session', async () => {
  const kept = await afterFirstTurn();
  kept.bridge.releaseConversation!();
  expect(kept.release).toHaveBeenCalledTimes(1);
  await kept.send(
    conversationRequest([first], second.question),
    reply(second.answer),
  );
  expect(kept.sessions()).toEqual(['session-1', 'session-2']);
});

test('a request outside a live conversation is sent unchanged', async () => {
  const kept = await afterFirstTurn();
  const request = conversationRequest([first], second.question);
  await kept.bridge.generate(request, 'replay');
  expect(kept.plain).toHaveBeenCalledWith(
    request,
    'replay',
    undefined,
    undefined,
  );
  expect(kept.wires).toHaveLength(1);
});

describe('a reply that reached its output limit', () => {
  const limited = { maxOutputTokens: 8 };
  const cut = (response: LanguageModelResponse) => ({
    ...response,
    outputTokenCount: 8,
  });

  test('is asked again in the same session, which kept nothing of it', async () => {
    const kept = await afterFirstTurn();
    const request = conversationRequest([first], second.question, limited);
    await kept.send(request, cut(reply('cut answer')));
    await kept.repeat(request, reply(second.answer));
    await kept.send(
      conversationRequest([first, second], 'third question'),
      reply('third answer'),
    );
    expect(new Set(kept.sessions())).toEqual(new Set(['session-1']));
    // The same request: every reply field, tool and saved exchange stays.
    expect(kept.wires[2]).toEqual(kept.wires[1]);
    expect(kept.read(2)).not.toContain('cut answer');
  });

  test('is followed by a new session in the next turn', async () => {
    const kept = await afterFirstTurn();
    await kept.send(
      conversationRequest([first], second.question, limited),
      cut(reply('cut answer')),
    );
    await kept.send(
      conversationRequest([first], 'third question'),
      reply('third answer'),
    );
    expect(kept.sessions()).toEqual(['session-1', 'session-1', 'session-2']);
  });
});
