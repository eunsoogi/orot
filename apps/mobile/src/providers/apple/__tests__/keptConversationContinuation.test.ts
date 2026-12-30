import { t } from '../../../i18n';
import { answerNotice } from '../../../ragConversation/answerNotices';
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
        history: saved.flatMap(exchange => [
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

const notice = answerNotice('ragConversation.literature.historicalEvidence');

test('reads the layout that the app writes for a saved exchange', () => {
  const { messages } = writtenRequest([{ question, answer }], 'next question');
  expect(messages[2]).toMatchObject({
    content: expect.stringMatching(
      /"previousConversation".*"questionFromPreviousConversation":0/u,
    ),
  });
});

describe('continues when the saved exchange is what this session answered', () => {
  test.each([
    ['exactly', answer, answer],
    ['with an app notice below it', answer, `${answer}\n\n${notice}`],
    [
      'with several app notices below it',
      answer,
      [
        answer,
        answerNotice('externalMedicalEvidence.answer.publicWebDisclaimer'),
        answerNotice('ragConversation.unreadSource.notice', {
          sources: t('ragConversation.unreadSource.personalRecord'),
        }),
        answerNotice('ragConversation.conversation.priorDialogueOmitted'),
      ].join('\n\n'),
    ],
    // Validation keeps the space that the model wrote at the end.
    [
      'with an app notice after a trailing space',
      `${answer} `,
      `${answer} \n\n${notice}`,
    ],
  ])('%s', async (_, own, saved) => {
    expect(
      await sessions(question, reply(own), { question, answer: saved }),
    ).toEqual(continued);
  });
});

describe('rebuilds when more than an app notice follows the same words', () => {
  test.each([
    ['text on the same line', answer, `${answer} More.`],
    ['text on the next line', answer, `${answer}\nMore.`],
    ['a notice on the next line', answer, `${answer}\n${notice}`],
    ['only a notice, after an empty reply', '   ', `\n\n${notice}`],
    [
      "another model's second paragraph",
      '충분히 쉬어 보세요.',
      '충분히 쉬어 보세요.\n\n증상이 3일 이상 계속되면 의료진과 상의하세요.',
    ],
    [
      'a changed paragraph',
      '기록을 확인했어요.',
      '기록을 확인했어요.\n\n사실은 복용 약이 없습니다.',
    ],
    [
      'a paragraph between the answer and a notice',
      answer,
      `${answer}\n\nMore.\n\n${notice}`,
    ],
    ['a paragraph after a notice', answer, `${answer}\n\n${notice}\n\nMore.`],
  ])('%s', async (_, own, saved) => {
    expect(
      await sessions(question, reply(own), { question, answer: saved }),
    ).toEqual(rebuilt);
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
