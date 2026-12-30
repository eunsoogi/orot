import {
  conversationRequestHistory,
  splitConversationTurn,
} from '../../../ragConversation/conversationRequestHistory';
import { unusedMemoryFields } from '../../../ragConversation/authoredReplyPreferenceSpan';
import {
  conversationRequest,
  keptConversation,
  reply,
  type Exchange,
} from '../testSupport/keptConversationFixture';

/** The request with its saved history as the app's own writer lays it out. */
function writtenRequest(
  saved: readonly Exchange[],
  question: string,
  header: Readonly<Record<string, unknown>> = {},
) {
  const { history = [] } = splitConversationTurn(
    JSON.stringify({
      ...conversationRequestHistory({
        previousConversation: saved.flatMap(exchange => [
          { role: 'user', content: exchange.question },
          { role: 'assistant', content: 'See priorDialogue.' },
        ]),
        priorDialogue: saved.map(exchange => ({ ...exchange })),
      }),
      ...header,
      question,
    }),
  );
  const [system, ...turn] = conversationRequest([], question).messages;
  return conversationRequest([], question, {
    messages: [
      system!,
      ...history.map(content => ({ role: 'user' as const, content })),
      ...turn,
    ],
    conversationPrefix: {
      hasHistory: history.length > 0,
      historyBlocks: Math.max(history.length, 1),
    },
  });
}

/** The sessions of two turns: the model replied `own`, the app saved `saved`. */
async function sessions(
  asked: string,
  own: ReturnType<typeof reply>,
  saved: Exchange,
  header?: Readonly<Record<string, unknown>>,
) {
  const kept = keptConversation();
  await kept.open();
  await kept.send(writtenRequest([], asked), own);
  await kept.send(
    writtenRequest([saved], 'next question', header),
    reply('next answer'),
  );
  return kept.sessions();
}
const continued = ['session-1', 'session-1'];
const rebuilt = ['session-1', 'session-2'];
const question = 'first question';
const answer = 'first answer';

describe('continues when the saved exchange is what this session answered', () => {
  test.each([
    ['exactly', answer],
    ['with an app notice below it', `${answer}\n\nSynthetic notice.`],
  ])('%s', async (_, saved) => {
    expect(
      await sessions(question, reply(answer), { question, answer: saved }),
    ).toEqual(continued);
  });
});

describe('rebuilds when only another part of the reply matches', () => {
  test('a corrected answer beside a quoted line of the question', async () => {
    const asked = '매일 일기를 써요.\n고마워요.';
    // The app lets the model fill this field for such a message.
    expect(unusedMemoryFields(asked)).toEqual([]);
    const own = reply('raw answer', {
      authoredMemorySpan: '매일 일기를 써요.',
    });
    expect(
      await sessions(asked, own, { question: asked, answer: 'corrected' }),
    ).toEqual(rebuilt);
  });

  test.each(['conversation', 'result'])(
    'a corrected answer to the question "%s"',
    async asked => {
      expect(
        await sessions(asked, reply('raw answer'), {
          question: asked,
          answer: 'corrected',
        }),
      ).toEqual(rebuilt);
    },
  );

  test("another model's turn whose question is the unsaved answer", async () => {
    expect(
      await sessions(question, reply('네.'), {
        question: '네.',
        answer: 'other model answer',
      }),
    ).toEqual(rebuilt);
  });

  test("another model's turn with the same answer to another question", async () => {
    expect(
      await sessions(question, reply('네.'), {
        question: 'other question',
        answer: '네.',
      }),
    ).toEqual(rebuilt);
  });

  test('a corrected answer that starts with the same words', async () => {
    expect(
      await sessions(question, reply('네.'), {
        question,
        answer: '네. 다만 아니에요.',
      }),
    ).toEqual(rebuilt);
  });
});

test.each([
  ['a summary', { priorDialogueSummary: 'short summary' }],
  ['an omission', { priorDialogueOmitted: 'Earlier turns were left out.' }],
])('rebuilds when the first header brings %s', async (_, header) => {
  expect(
    await sessions(question, reply(answer), { question, answer }, header),
  ).toEqual(rebuilt);
});
