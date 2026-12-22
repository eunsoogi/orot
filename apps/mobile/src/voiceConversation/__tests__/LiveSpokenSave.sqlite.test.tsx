import { liveSpokenSaveCall } from '../testSupport/liveSpokenSaveCall';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { isLocalConversationMemoryId } from '@orot/storage';
import { conversationToolIds as ids } from '../../conversationTools/conversationToolDeclarations';
import { authoredRoutineMemoryDeviceOwner } from '../../storage/ordinaryConversationMemoryDeviceOwner';

const statement = '저는 매일 아침에 삼십 분씩 걸어요';
const request = `${statement}. 이거 기억해 줘`;
const kept = `${statement}.`;
const press = (id: string) => fireEvent.press(screen.getByTestId(id));
const approve = () => press('voice-action-save');

test.each([
  [ids.currentStatement, 'statement', true],
  [ids.statedMemory, 'userMessage', false],
] as const)(
  'a spoken request saves the transcript’s own words once approved: %s',
  async (tool, field, localOnly) => {
    await liveSpokenSaveCall(async call => {
      await call.say(request);
      // The model hears the words; it does not copy the app's punctuation.
      await call.ask(tool, { [field]: statement }, 'first');
      await call.confirmation(kept);
      expect(call.results()).toEqual([]);
      expect(await call.saved()).toEqual([]);
      await approve();
      await waitFor(() =>
        expect(call.results()).toEqual([{ tool, status: 'saved' }]),
      );
      const saved = await call.saved();
      expect(saved.map(entry => entry.text)).toEqual([kept]);
      expect(isLocalConversationMemoryId(saved[0]!.id)).toBe(localOnly);
      expect(screen.queryByTestId('voice-action-save')).toBeNull();
    });
  },
);

test('a call with the older voice consent still confirms and saves', async () => {
  const tool = ids.currentStatement;
  await liveSpokenSaveCall(async call => {
    await call.say(request);
    await call.ask(tool, { statement }, 'first');
    await call.confirmation(kept);
    expect(call.writes).toEqual([]);
    await approve();
    await waitFor(() =>
      expect(call.results()).toEqual([{ tool, status: 'saved' }]),
    );
    expect((await call.saved()).map(entry => entry.text)).toEqual([kept]);
  }, 'common-tools-v3');
});

test('an earlier statement of the same call is saved from its own line', async () => {
  const tool = ids.priorStatement;
  await liveSpokenSaveCall(async call => {
    await call.say(kept, 'observed-1');
    await call.say('방금 말한 거 기억해 줘', 'observed-3');
    await call.ask(tool, { userMessage: statement }, 'first');
    await call.confirmation(kept);
    await approve();
    await waitFor(() =>
      expect(call.results()).toEqual([{ tool, status: 'saved' }]),
    );
    expect((await call.saved()).map(entry => entry.text)).toEqual([kept]);
  });
});

test.each([
  ['words the user never said', request, '저는 매일 저녁에 수영을 해요'],
  ['a changed detail', request, '저는 매일 아침에 오십 분씩 걸어요'],
  ['a summary', request, '아침 걷기'],
  ['part of a sentence', request, '아침에 삼십 분씩 걸어요'],
  ['a refusal', `${statement}. 이건 기억하지 마`, statement],
  ['no transcript', undefined, statement],
])('saves nothing and asks nothing for %s', async (_, said, proposed) => {
  const tool = ids.currentStatement;
  await liveSpokenSaveCall(async call => {
    if (said) await call.say(said);
    await call.ask(tool, { statement: proposed }, 'first');
    await waitFor(() =>
      expect(call.results()).toEqual([{ tool, status: 'not_saved' }]),
    );
    expect(screen.queryByTestId('voice-action-save')).toBeNull();
    expect(call.writes).toEqual([]);
    expect(await call.saved()).toEqual([]);
  });
});

test('a nomination without the Settings permission saves nothing and never asks', async () => {
  const tool = ids.ordinaryMemory;
  await liveSpokenSaveCall(async call => {
    await call.say(kept);
    await call.ask(tool, { statement }, 'first');
    await waitFor(() =>
      expect(call.results()).toEqual([{ tool, status: 'not_saved' }]),
    );
    await call.ask(tool, { statement: '' }, 'second');
    await waitFor(() =>
      expect(call.results()).toEqual([
        { tool, status: 'not_saved' },
        { tool, status: 'nothing_to_save' },
      ]),
    );
    expect(screen.queryByTestId('voice-action-save')).toBeNull();
    expect(call.writes).toEqual([]);
  });
});

test.each([ids.ordinaryMemory, ids.currentStatement])(
  'the Settings permission to save without asking also covers a call: %s',
  async tool => {
    const routine = '저는 매일 책을 읽어요.';
    const later = '저는 매일 일기를 써요.';
    await liveSpokenSaveCall(async call => {
      const owner = await authoredRoutineMemoryDeviceOwner.openOwner();
      expect(await owner.enable(() => true)).toBe(true);
      await call.say(routine);
      await call.ask(tool, { statement: routine }, 'first');
      await waitFor(() =>
        expect(call.results()).toEqual([{ tool, status: 'saved' }]),
      );
      expect(screen.queryByTestId('voice-action-save')).toBeNull();
      expect((await call.saved()).map(entry => entry.text)).toEqual([routine]);
      // Once it is off again, new words need the user's decision.
      await owner.revoke();
      await call.say(later, 'observed-3');
      await call.ask(tool, { statement: later }, 'second');
      if (tool === ids.currentStatement) await call.confirmation(later);
      else
        await waitFor(() =>
          expect(call.results()[1]).toEqual({ tool, status: 'not_saved' }),
        );
      expect(await call.saved()).toHaveLength(1);
    });
  },
);
