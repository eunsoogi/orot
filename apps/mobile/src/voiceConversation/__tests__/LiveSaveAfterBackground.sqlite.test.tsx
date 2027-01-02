import { liveSpokenSaveCall } from '../testSupport/liveSpokenSaveCall';
import { liveStoredSaveCall } from '../testSupport/liveStoredSaveCall';
import {
  questionAndAnswer,
  savedTexts,
  saves,
  spoken,
  withCall,
} from '../testSupport/spokenAnswerCall';
import { act, waitFor } from '@testing-library/react-native';
import { conversationToolIds as ids } from '../../conversationTools/conversationToolDeclarations';
import { generatedSaveDeclarations } from '../../conversationTools/generatedSaveDeclarations';
import { heldWrite, interruptWrite } from '../testSupport/aroundLiveSaveWrite';
import {
  leaveForBackground,
  returnFromBackground,
} from '../testSupport/liveSaveInterruptions';

const statement = '저는 매일 아침에 삼십 분씩 걸어요.';
const request = `${statement} 이거 기억해 줘`;

test('a call that goes on behind another app keeps what the user says', () =>
  liveSpokenSaveCall(async call => {
    await leaveForBackground(call);
    await call.say(request);
    await call.change({ from: statement }, 'first');
    await waitFor(() =>
      expect(call.results()).toEqual([{ tool: ids.changes, status: 'saved' }]),
    );
    await returnFromBackground(call);
    expect((await call.saved()).map(({ text }) => text)).toEqual([statement]);
    expect(await call.lines()).toEqual(['memory save done']);
  }));

test('leaving and returning during the write keeps the words once', () =>
  liveSpokenSaveCall(async call => {
    const write = heldWrite();
    call.interruptNextWrite(next =>
      interruptWrite(next, 'before the commit', write.hold),
    );
    await call.say(request);
    await call.change({ from: statement }, 'first');
    await write.started;
    await leaveForBackground(call);
    await returnFromBackground(call);
    await act(async () => write.release());
    await waitFor(() =>
      expect(call.results()).toEqual([{ tool: ids.changes, status: 'saved' }]),
    );
    expect(await call.saved()).toHaveLength(1);
  }));

test.each(generatedSaveDeclarations.map(({ name }) => name))(
  'a call that goes on behind another app keeps a stored original: %s',
  tool =>
    liveStoredSaveCall(tool, async call => {
      await leaveForBackground(call);
      await call.ask('first');
      await waitFor(() =>
        expect(call.results()).toEqual([{ tool, status: 'saved' }]),
      );
      expect(await call.original.saved()).toEqual([call.original.id]);
    }),
);

test('an answer just heard is kept while the app is away', () =>
  withCall(async (call, captions) => {
    await leaveForBackground(call);
    await questionAndAnswer(captions);
    await call.ask('first');
    await saves(call, 'saved');
    expect(await savedTexts(call)).toEqual([spoken]);
  }));

test.each(['before it is asked', 'during the write'])(
  'a device locked %s keeps nothing, and the call says so once it is unlocked',
  when =>
    liveSpokenSaveCall(async call => {
      await call.say(request);
      if (when === 'during the write') {
        const write = heldWrite();
        // iOS refuses every write of a locked device.
        call.interruptNextWrite(() => async () => {
          await write.hold();
          throw new Error('Synthetic locked store');
        });
        await call.change({ from: statement }, 'first');
        await write.started;
        await act(async () => call.lock());
        await act(async () => write.release());
      } else {
        await act(async () => call.lock());
        await call.change({ from: statement }, 'first');
      }
      await act(async () => {});
      expect(await call.saved()).toEqual([]);
      expect(await call.lines()).toEqual([]);
      await act(async () => call.unlock());
      await waitFor(async () =>
        expect(await call.lines()).toEqual(['memory save failed']),
      );
      expect(await call.saved()).toEqual([]);
      expect(call.results()).not.toContainEqual({
        tool: ids.changes,
        status: 'saved',
      });
    }),
);

test.each(['lease', 'storage'] as const)(
  'words of a conversation whose session changed are not kept: %s',
  change =>
    liveSpokenSaveCall(async call => {
      // The conversation already has a stored session when this save is asked.
      await call.say(request);
      await call.change({ from: statement }, 'first');
      await waitFor(() => expect(call.results()).toHaveLength(1));
      const write = heldWrite();
      call.interruptNextWrite(next =>
        interruptWrite(next, 'before the commit', write.hold),
      );
      const other = '저는 매일 저녁에 책을 읽어요.';
      await call.say(other, 'observed-3');
      await call.change({ from: other }, 'second');
      await write.started;
      if (change === 'lease') await call.renewLease();
      else await call.expireSession();
      await act(async () => write.release());
      await waitFor(() =>
        expect(call.results()[1]).toEqual({
          tool: ids.changes,
          status: 'not_saved',
        }),
      );
      expect(await call.saved()).toHaveLength(1);
    }),
);
