import '../../aiFeatures/integration/testSupport/remoteConversationKeychain';
import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/memoryDatabase';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { act, render, screen, within } from '@testing-library/react-native';
import { conversationSavedHistoryDisplayOption } from '../../aiFeatures/integration/conversationSavedHistoryDisplayOption';
import {
  modelReply,
  savedWords,
} from '../../aiFeatures/integration/testSupport/rememberingModel';
import type { ProposedChangeFields } from '../../conversationTools/changeDeclaration';
import { createConversationSessionRetention } from '../conversationSessionRetention';
import { createConversationSessions } from '../conversationSessions';
import { Transcript } from '../testSupport/savedHistoryDisplayFixture';
import { tellInApp } from '../testSupport/tellInApp';

const providers = [APPLE_PROVIDER_ID, 'anthropic-api'];
const allergy = '저는 땅콩 알레르기가 있어요.';
const medicine = '저는 아침마다 혈압약 5mg을 먹어요.';
const stopped = '이제 그 혈압약은 안 먹어요.';
const thanks = '오늘 산책하기 좋은 시간을 알려 줘.';
const removal: ProposedChangeFields = {
  action: 'forget',
  item: 'memory',
  target: '혈압약',
  from: '',
  text: '',
};
/** The message that the person sends now. */
let telling = '';
/** The model proposes these for that message. */
const proposing =
  (entries: Record<string, readonly ProposedChangeFields[]>) => () =>
    entries[telling] ?? [];
const tell = (words: string) => {
  telling = words;
  return f.tell(words);
};

let f: Awaited<ReturnType<typeof tellInApp>>;
afterEach(() => f.close());

describe.each(providers)('%s', provider => {
  test.each([
    ['typed', false],
    ['spoken', true],
  ])('keeps a %s health fact and says so in its answer', async (_, spoken) => {
    f = await tellInApp(provider, {
      spoken,
      model: { changes: proposing({ [allergy]: [savedWords(allergy)] }) },
    });
    await tell(allergy);
    expect(await f.savedNotes()).toEqual([allergy]);
    expect(f.lines()).toEqual(['기억에 저장했어요 | 보기 | 실행 취소']);
    const bubbles = screen.getAllByTestId('conversation-assistant-message');
    expect(bubbles).toHaveLength(1);
    expect(
      within(bubbles[0]!).getByText('기억에 저장했어요'),
    ).toBeOnTheScreen();
    expect(f.alert).not.toHaveBeenCalled();
    // The app wrote the line. The stored answer holds only the answer.
    expect(
      JSON.stringify(f.session().messages.map(message => message.content)),
    ).not.toContain('저장했어요');

    await f.press('보기');
    expect(f.open).toHaveBeenCalledWith({
      kind: 'manual_history',
      id: expect.stringContaining('conversation-local-memory:'),
    });
  });

  test('asks the model as often with a memory as without one', async () => {
    const requests = async (changes: readonly ProposedChangeFields[]) => {
      f = await tellInApp(provider, { model: { changes } });
      await tell(allergy);
      const { offered } = f.model;
      const kept = await f.savedNotes();
      if (!changes.length) await f.close();
      return { offered: [...offered], kept };
    };
    const without = await requests([]);
    const kept = await requests([savedWords(allergy)]);
    expect(without.kept).toEqual([]);
    expect(kept.kept).toEqual([allergy]);
    expect(kept.offered).toEqual(without.offered);
    expect(kept.offered).toContain(true);
  });

  test('changes and removes a memory at once, and takes each back', async () => {
    const less = '저는 이제 혈압약을 10mg 먹어요.';
    f = await tellInApp(provider, {
      model: {
        changes: proposing({
          [medicine]: [savedWords(medicine)],
          [less]: [{ ...savedWords(less), action: 'change', target: '혈압약' }],
          [stopped]: [removal],
        }),
      },
    });
    // Whatever happens to the memory, the open conversation stays as it is.
    let most = 0;
    const lost: number[] = [];
    f.conversations().subscribe(() => {
      const { length } = f.session().messages;
      if (length < most) lost.push(length);
      most = Math.max(most, length);
    });
    await tell(medicine);
    await tell(less);
    expect(f.lines().at(-1)).toBe('기억을 수정했어요 | 보기 | 실행 취소');
    expect(await f.savedNotes()).toEqual([less]);
    await f.press('실행 취소');
    expect(await f.savedNotes()).toEqual([medicine]);
    expect(f.lines().at(-1)).toBe('실행 취소했어요');

    await tell(stopped);
    expect(await f.savedNotes()).toEqual([]);
    expect(f.lines().at(-1)).toBe(
      `기억을 삭제했어요 · ${medicine} | 실행 취소`,
    );
    // The removed words are only in the row, never in the conversation.
    expect(f.session().messages.at(-1)!.content).not.toContain('5mg');
    await f.press('실행 취소');
    expect(await f.savedNotes()).toEqual([medicine]);
    expect(f.lines().at(-1)).toBe('실행 취소했어요');
    expect(f.alert).not.toHaveBeenCalled();
    expect(lost).toEqual([]);
    expect(f.session().messages).toHaveLength(6);
  });

  test('a save that fails leaves the answer and says that it failed', async () => {
    f = await tellInApp(provider, {
      model: { changes: [savedWords(allergy)] },
    });
    await f.database.execute(
      "CREATE TRIGGER refuse_note BEFORE INSERT ON manual_history_entries BEGIN SELECT RAISE(ABORT, 'synthetic'); END",
    );
    await tell(allergy);
    expect(f.session().messages.at(-1)!.content).toContain(modelReply);
    expect(f.session().error).toBeFalsy();
    expect(await f.savedNotes()).toEqual([]);
    expect(f.lines()).toEqual(['기억에 저장하지 못했어요']);
  });

  test('with the switch off it keeps only what the person asks to keep', async () => {
    const asked = `${allergy} 이 내용을 기억해 줘.`;
    f = await tellInApp(provider, {
      automatic: false,
      model: { changes: [savedWords(allergy)] },
    });
    await tell(allergy);
    expect(await f.savedNotes()).toEqual([]);
    expect(f.lines()).toEqual([]);
    await tell(asked);
    expect(await f.savedNotes()).toEqual([allergy]);
    expect(f.lines()).toEqual(['기억에 저장했어요 | 보기 | 실행 취소']);
  });

  test('the answer does not wait for the save', async () => {
    let finish = () => {};
    const saving = new Promise<void>(resolve => {
      finish = resolve;
    });
    f = await tellInApp(provider, {
      model: { changes: proposing({ [allergy]: [savedWords(allergy)] }) },
      onSave: async save => {
        await saving;
        return save();
      },
    });
    const told = tell(allergy);
    await screen.findByText(new RegExp(modelReply));
    expect(f.session().busy).toBe(false);
    expect(await f.savedNotes()).toEqual([]);
    await act(async () => finish());
    await told;
    expect(await f.savedNotes()).toEqual([allergy]);
  });

  test('the row is the same after leaving, returning and opening again', async () => {
    f = await tellInApp(provider, {
      model: { changes: proposing({ [allergy]: [savedWords(allergy)] }) },
    });
    await tell(allergy);
    const row = f.lines();
    expect(row).toHaveLength(1);
    await f.cover(true);
    expect(f.lines()).toEqual(row);
    await act(async () => f.app.move('background'));
    expect(f.lines()).toEqual(row);
    await act(async () => f.app.move('active'));
    await f.cover(false);
    expect(f.lines()).toEqual(row);

    // The same stored conversation on a screen that was never open before.
    const [stored] = await f.storage.listCompletionIdentities();
    const { rows } = await f.database.execute(
      'SELECT created_at FROM conversation_requests',
    );
    const unused = jest.fn();
    const fresh = createConversationSessions({
      retention: createConversationSessionRetention({
        openStorage: async () => f.storage,
        now: () => '2026-11-17T00:00:00.000Z',
        createId: unused,
      }),
      restoreSession: unused,
      restoreSessionPage: unused,
      readSavedHistoryDisplay: conversationSavedHistoryDisplayOption(
        async () => f.storage,
      ),
    });
    const again = await render(<Transcript store={fresh} />);
    await act(async () => {
      await fresh.attachExisting(
        stored!.sessionId,
        stored!.sessionVersion,
        String(rows[0]!.created_at),
      );
    });
    const [line] = await again.findAllByTestId('conversation-change');
    expect(line).toHaveTextContent(/^기억에 저장했어요/);
    await again.unmount();
    fresh.dispose();
  });
});

test('nothing is kept from a message without a fact', async () => {
  f = await tellInApp('anthropic-api', { model: {} });
  await tell(thanks);
  expect(await f.savedNotes()).toEqual([]);
  expect(f.lines()).toEqual([]);
});
