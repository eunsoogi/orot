import '../../aiFeatures/integration/testSupport/remoteConversationKeychain';
import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/memoryDatabase';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { act, screen, waitFor } from '@testing-library/react-native';
import {
  modelReply,
  savedWords,
} from '../../aiFeatures/integration/testSupport/rememberingModel';
import { exerciseDisplayTransitions } from '../../../test-support/displayTransitions';
import { conversationChangeUndoMs } from '../../storage/conversationChangeExpiry';
import {
  conversationChangeFixture,
  forget,
  save,
} from '../../storage/testSupport/conversationChangeFixture';
import { shownChangeLines } from '../testSupport/shownChangeLines';
import { settle } from '../testSupport/leaveWhileRemembering';
import { tellInApp } from '../testSupport/tellInApp';

const medicine = '저는 아침마다 혈압약 5mg을 먹어요.';

test.each([APPLE_PROVIDER_ID, 'anthropic-api'])(
  'taking a change back does not stop the answer under way: %s',
  async provider => {
    let answer = () => {};
    const open = new Promise<void>(resolve => {
      answer = resolve;
    });
    let held = false;
    let waiting = false;
    const f = await tellInApp(provider, {
      model: {
        changes: () => (held ? [] : [savedWords(medicine)]),
        async onAsk() {
          if (!held) return;
          waiting = true;
          await open;
        },
      },
    });
    try {
      await f.tell(medicine);
      held = true;
      const next = f.tell('오늘은 어떤 이야기를 할까?');
      await waitFor(() => expect(waiting).toBe(true));
      await f.press('실행 취소');
      expect(await f.savedNotes()).toEqual([]);
      expect(f.session().busy).toBe(true);
      expect(f.session().messages[0]!.content).toBe(medicine);
      answer();
      await next;
      expect(f.session().messages.at(-1)!.content).toContain(modelReply);
      expect(f.session().error).toBeFalsy();
    } finally {
      answer();
      await f.close();
    }
  },
);

const forgetting = '혈압약 얘기는 잊어줘.';
const allergy = '저는 땅콩 알레르기가 있어요.';

test.each([APPLE_PROVIDER_ID, 'anthropic-api'])(
  'an undo pressed after its seven days says that it failed: %s',
  async provider => {
    let telling = '';
    const f = await tellInApp(provider, {
      model: {
        changes: () =>
          telling === forgetting
            ? [
                {
                  action: 'forget',
                  item: 'memory',
                  target: '혈압약',
                  from: '',
                  text: '',
                },
              ]
            : [savedWords(telling)],
      },
    });
    try {
      for (const words of [medicine, forgetting, allergy]) {
        telling = words;
        await f.tell(words);
      }
      const removed = `기억을 삭제했어요 · ${medicine} | 실행 취소`;
      const kept = '기억에 저장했어요 | 보기 | 실행 취소';
      expect(f.lines().slice(1)).toEqual([removed, kept]);
      // A long text that was deleted takes one line.
      expect(screen.getByText(/기억을 삭제했어요 ·/)).toHaveProp(
        'numberOfLines',
        1,
      );
      const shown = f.lines();
      const later = Date.now() + conversationChangeUndoMs + 1;
      jest.spyOn(Date, 'now').mockReturnValue(later);

      // Time, leaving, returning and locking change nothing on the screen.
      await exerciseDisplayTransitions(f.app, () =>
        expect(f.lines()).toEqual(shown),
      );
      await settle();
      expect(f.lines()).toEqual(shown);

      await f.press('실행 취소');
      const failed = '실행 취소하지 못했어요';
      expect(await f.savedNotes()).toEqual([allergy]);
      // Only the pressed line changes.
      expect(f.lines().slice(1)).toEqual([removed, failed]);
      await f.press('실행 취소');
      expect(await f.savedNotes()).toEqual([allergy]);
      expect(f.lines().slice(1)).toEqual([failed, failed]);
      expect(f.alert).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  },
);

test('a line drawn again after seven days offers no undo', async () => {
  let telling = medicine;
  const f = await tellInApp('anthropic-api', {
    model: {
      changes: () =>
        telling === medicine
          ? [savedWords(medicine)]
          : [
              {
                action: 'forget',
                item: 'memory',
                target: '혈압약',
                from: '',
                text: '',
              },
            ],
    },
  });
  try {
    await f.tell(medicine);
    telling = forgetting;
    await f.tell(forgetting);
    expect(f.lines().at(-1)).toContain(medicine);
    const later = Date.now() + conversationChangeUndoMs + 1;
    jest.spyOn(Date, 'now').mockReturnValue(later);
    await act(async () => f.openAnotherAndReturn());
    await waitFor(() => expect(f.lines().at(-1)).toBe('기억을 삭제했어요'));

    // The same for a new start of the app.
    const { rows } = await f.database.execute(
      "SELECT request_id FROM conversation_changes WHERE action = 'forget'",
    );
    const again = await shownChangeLines(f.database, [
      String(rows[0]!.request_id),
    ]);
    expect(again.lines()).toEqual(['기억을 삭제했어요']);
    await again.close();
  } finally {
    await f.close();
  }
});

test.each([
  ['no messages', false],
  ['messages', true],
])(
  'a line drawn again after a conversation with %s offers no undo once its time is over',
  async (_, filled) => {
    const f = await conversationChangeFixture();
    try {
      await f.say(medicine, [save(medicine, medicine)]);
      const { requestId } = await f.say(forgetting, [forget('혈압약')]);
      const other = await f.say(allergy, [save(allergy, allergy)], {
        sessionId: 'other',
      });
      const shown = await shownChangeLines(f.database, [requestId]);
      expect(shown.lines()[0]).toContain(medicine);
      const later = Date.now() + conversationChangeUndoMs + 1;
      jest.spyOn(Date, 'now').mockReturnValue(later);
      await shown.show(filled ? [other.requestId] : []);
      expect(shown.lines()).toHaveLength(filled ? 1 : 0);
      await shown.show([requestId]);
      expect(shown.lines()).toEqual(['기억을 삭제했어요']);
      await shown.close();
    } finally {
      jest.restoreAllMocks();
      f.close();
    }
  },
);
