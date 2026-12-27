import { liveSpokenSaveCall } from '../testSupport/liveSpokenSaveCall';
import { screen, waitFor } from '@testing-library/react-native';
import { conversationToolIds as ids } from '../../conversationTools/conversationToolDeclarations';
import { fakeCallCaptions } from '../testSupport/fakeCallCaptions';
import { press, shown } from '../testSupport/spokenAnswerCall';

const statement = '저는 매일 아침에 삼십 분씩 걸어요.';
const answer = '걷기에 대한 합성 답변이에요.';
const answerTarget = { target: 'previous_completed_answer' };

type Call = Parameters<Parameters<typeof liveSpokenSaveCall>[0]>[0];
const statuses = (call: Call, ...expected: string[]) =>
  waitFor(() =>
    expect(
      call.results().map(result => (result as { status: string }).status),
    ).toEqual(expected),
  );

test.each([
  ['approved', 'save', 'saved'],
  ['declined', 'cancel', 'not_saved'],
] as const)(
  'the reply to a save of the user’s own words is not the answer: %s',
  (_name, decision, status) =>
    liveSpokenSaveCall(async call => {
      const captions = fakeCallCaptions(call);
      await captions.user('합성 질문');
      await captions.assistant(answer);
      await captions.user(`${statement} 이거 기억해 줘`);
      await call.ask(ids.currentStatement, { statement }, 'first');
      await call.confirmation(statement);
      await press(decision);
      await statuses(call, status);
      await captions.assistant('네, 처리했어요.');
      await captions.user('아까 그 답 저장해 줘');
      await call.ask(ids.answer, answerTarget, 'second');
      await shown(answer);
      await press('save');
      await statuses(call, status, 'saved');
      const [saved] = await call.storage.listSavedConversationAnswers();
      expect(
        await call.storage.readSavedConversationAnswer(
          saved!.artifactId,
          () => true,
        ),
      ).toBe(answer);
    }),
);

test('without an earlier answer, the reply to such a save is not offered', () =>
  liveSpokenSaveCall(async call => {
    const captions = fakeCallCaptions(call);
    await captions.user(`${statement} 이거 기억해 줘`);
    await call.ask(ids.currentStatement, { statement }, 'first');
    await call.confirmation(statement);
    await press('save');
    await statuses(call, 'saved');
    await captions.assistant('기억했어요.');
    await captions.user('그 답 저장해 줘');
    await call.ask(ids.answer, answerTarget, 'second');
    await statuses(call, 'saved', 'nothing_to_save');
    expect(screen.queryByTestId('voice-action-save')).toBeNull();
    expect(await call.storage.listSavedConversationAnswers()).toEqual([]);
  }));

test('the reply to words nobody asked to save stays the newest answer', () =>
  liveSpokenSaveCall(async call => {
    const captions = fakeCallCaptions(call);
    await captions.user('합성 질문');
    await captions.assistant('더 오래된 답');
    await captions.user(statement);
    await call.ask(ids.ordinaryMemory, { statement }, 'first');
    await statuses(call, 'not_saved');
    await captions.assistant(answer);
    await captions.user('그 답 저장해 줘');
    await call.ask(ids.answer, answerTarget, 'second');
    await shown(answer);
    expect(screen.queryByText('더 오래된 답')).toBeNull();
  }));
