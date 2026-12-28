// Synthetic rows only: what the text of a stored visit answer says beside its
// card for reading only, and what is copied from it.
import { t } from '../../i18n';
import { bindArchivedVisitBookmark } from '../../storage/archivedVisitBookmarkIdentity';
import { conversationBubbleCopyText } from '../conversationBubbleCopyText';
import type { SavedHistoryDisplayRow } from '../conversationSavedHistoryDisplay';
import { savedHistoryTranscript } from '../conversationSavedHistoryDisplay';

const ready = t('visitQuestions.conversation.answer.ready');
const notice = '합성 사진 1장을 반영하지 못했어요.';
const marker = () =>
  bindArchivedVisitBookmark(
    {
      id: 'turn',
      sessionId: 'session',
      createdAt: '2026-10-07T04:00:00.000Z',
      revision: 'synthetic',
      appointmentId: 'visit',
    },
    0,
  );

const drawn = (answer: string, extra: object = {}, question = '합성 요청') => {
  const row = {
    kind: 'answer',
    id: 'turn',
    createdAt: '2026-10-07T04:00:00.000Z',
    question,
    answer,
    ...extra,
  } as SavedHistoryDisplayRow;
  const [user, reply] = savedHistoryTranscript(
    [{ row, questionId: -1, answerId: -2 }],
    [],
  );
  // The stored text is only read.
  expect(row).toMatchObject({ answer });
  return { user: user!, reply: reply! };
};

test.each([
  ['the sentence alone', ready, '', undefined],
  ['the sentence and a notice', `${ready}\n\n${notice}`, notice, notice],
  [
    'the sentence and two notices',
    `${ready}\n\n${notice}\n\n${notice}`,
    `${notice}\n\n${notice}`,
    `${notice}\n\n${notice}`,
  ],
])('leaves out only %s of the app', (_name, answer, shown, copied) => {
  const { reply } = drawn(answer, { archivedVisitBookmark: marker() });
  expect(reply.content).toBe(shown);
  expect(conversationBubbleCopyText(reply)).toBe(copied);
});

test.each([
  ['a model wrote it in an answer without a card', ready, {}],
  ['a model wrote more with it, without a card', `${ready}\n\n${notice}`, {}],
  [
    'it is not the opening of the answer',
    `${notice}\n\n${ready}`,
    { card: true },
  ],
  ['other words follow it in its paragraph', `${ready} 합성`, { card: true }],
  ['the answer is partial', ready, { card: true, partial: true }],
])('keeps the sentence when %s', (_name, answer, { card, ...extra }: any) => {
  const { reply } = drawn(answer, {
    ...extra,
    ...(card ? { archivedVisitBookmark: marker() } : {}),
  });
  expect(reply.content).toBe(answer);
  expect(conversationBubbleCopyText(reply)).toBe(answer);
});

test('keeps the sentence that a person wrote in the request of a card', () => {
  const { user } = drawn(ready, { archivedVisitBookmark: marker() }, ready);
  expect(user.content).toBe(ready);
  expect(conversationBubbleCopyText(user)).toBe(ready);
});
