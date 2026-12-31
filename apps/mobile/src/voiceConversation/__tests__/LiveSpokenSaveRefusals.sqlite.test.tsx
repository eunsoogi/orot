import { liveSpokenSaveCall } from '../testSupport/liveSpokenSaveCall';
import { act, waitFor } from '@testing-library/react-native';
import { conversationToolIds as ids } from '../../conversationTools/conversationToolDeclarations';
import { createConversationMemorySwitch } from '../../storage/conversationMemorySwitch';
import { heldWrite, interruptWrite } from '../testSupport/aroundLiveSaveWrite';
import {
  liveSaveInterruptions,
  press,
  type LiveSaveInterruptions,
} from '../testSupport/liveSaveInterruptions';
import { cancelFakeLiveChallenge } from '../testSupport/muteAndResumeLiveCall';

type Call = Parameters<Parameters<typeof liveSpokenSaveCall>[0]>[0];
const tool = ids.changes;
const statement = '저는 매일 아침에 삼십 분씩 걸어요.';
const request = `${statement} 이거 기억해 줘`;
const saved = { tool, status: 'saved' };

// Native proves the run right before the write, so the next test ends it there.
const interruptions: LiveSaveInterruptions<Call> = {
  ...liveSaveInterruptions,
  'another conversation': [async call => call.openAnotherConversation(), []],
};

test.each(
  Object.keys(interruptions).filter(reason => reason !== 'another run'),
)(
  'a write that the call no longer owns stores nothing and says so: %s',
  async reason => {
    const [interrupt] = interruptions[reason]!;
    await liveSpokenSaveCall(async call => {
      const write = heldWrite();
      call.interruptNextWrite(next =>
        interruptWrite(next, 'before the commit', write.hold),
      );
      await call.say(request);
      await call.change({ from: statement }, 'first');
      await write.started;
      await interrupt(call);
      await act(async () => write.release());
      await waitFor(() => expect(call.writes).toHaveLength(1));
      await waitFor(async () =>
        expect(await call.lines()).toEqual(['memory save failed']),
      );
      expect(await call.saved()).toEqual([]);
      expect(call.results()).not.toContainEqual(saved);
    });
  },
);

test('a write whose conversation was deleted leaves no line', () =>
  liveSpokenSaveCall(async call => {
    const write = heldWrite();
    call.interruptNextWrite(next =>
      interruptWrite(next, 'before the commit', write.hold),
    );
    await call.say(request);
    await call.change({ from: statement }, 'first');
    await write.started;
    await call.expireSession();
    await press('voice-call-end');
    await act(async () => write.release());
    await act(async () => {});
    expect(await call.saved()).toEqual([]);
    expect(await call.lines()).toEqual([]);
  }));

test.each(['a request to remember', 'a fact said in passing'])(
  'with the switch off an interrupted call says only that it did not keep %s',
  async what => {
    await liveSpokenSaveCall(async call => {
      const asked = what === 'a request to remember';
      await createConversationMemorySwitch(call.database).revoke();
      const write = heldWrite();
      call.interruptNextWrite(next =>
        interruptWrite(next, 'before the commit', write.hold),
      );
      await call.say(asked ? request : statement);
      await call.change({ from: statement }, 'first');
      await write.started;
      await press('voice-call-mute');
      await act(async () => write.release());
      await act(async () => {});
      expect(await call.saved()).toEqual([]);
      expect(await call.lines()).toEqual(asked ? ['memory save failed'] : []);
    });
  },
);

test('a run that native no longer owns keeps nothing and says so', () =>
  liveSpokenSaveCall(async call => {
    call.native.isLiveCommonConversationToolCurrent.mockImplementation(
      () => false,
    );
    await call.say(request);
    await call.change({ from: statement }, 'first');
    await waitFor(async () =>
      expect(await call.lines()).toEqual(['memory save failed']),
    );
    expect(await call.saved()).toEqual([]);
    expect(call.results()).not.toContainEqual(saved);
  }));

test('a repeated or late event of a finished save writes nothing again', async () => {
  await liveSpokenSaveCall(async call => {
    await call.say(request);
    await call.change({ from: statement }, 'first');
    await waitFor(() => expect(call.results()).toEqual([saved]));
    // The same native event again, then a new event for the same words.
    await call.change({ from: statement }, 'first');
    expect(call.writes).toHaveLength(1);
    await call.change({ from: statement }, 'second');
    await waitFor(() =>
      expect(call.results()).toEqual([
        saved,
        { tool, status: 'nothing_to_save' },
      ]),
    );
    expect((await call.saved()).map(entry => entry.text)).toEqual([statement]);
    // After the call closes, no event can start another save.
    await press('voice-call-end');
    await call.change({ from: statement }, 'third');
    expect(call.results()).toHaveLength(2);
    expect(await call.saved()).toHaveLength(1);
  });
});

test('a write without a receipt is reported as unknown', async () => {
  await liveSpokenSaveCall(async call => {
    call.loseNextReceipt();
    await call.say(request);
    await call.change({ from: statement }, 'first');
    await waitFor(() =>
      expect(call.results()).toEqual([{ tool, status: 'unknown' }]),
    );
    // Asking again finds the stored words, so they are never kept twice.
    await call.change({ from: statement }, 'second');
    await waitFor(() => expect(call.results()).toHaveLength(2));
    expect(await call.saved()).toHaveLength(1);
  });
});

// Native alone knows whether the first part of a result has left the phone.
test.each(['finishes', 'cancels'] as const)(
  'a mute after the save leaves its result to native, which %s it',
  async outcome => {
    await liveSpokenSaveCall(async call => {
      let settle!: (delivered: boolean) => void;
      call.native.settleLiveCommonConversationResult.mockImplementationOnce(
        () => new Promise(resolve => (settle = resolve)),
      );
      await call.say(request);
      await call.change({ from: statement }, 'first');
      await waitFor(() => expect(call.results()).toEqual([saved]));
      await press('voice-call-mute');
      expect(call.native.pauseRealtimeCall).toHaveBeenCalledWith(call.callId);
      expect(
        call.native.retireLiveCommonConversationResult,
      ).not.toHaveBeenCalled();
      if (outcome === 'cancels')
        await act(async () => cancelFakeLiveChallenge(call.callId, 'first'));
      await act(async () => settle(outcome === 'finishes'));
      // The words stay saved once, whether or not the call heard about it.
      expect(call.results()).toEqual([saved]);
      expect(call.reports()).toEqual(
        outcome === 'cancels' ? [['first', 'saved']] : [],
      );
      expect((await call.saved()).map(entry => entry.text)).toEqual([
        statement,
      ]);
      expect(call.native.closeLiveCall).not.toHaveBeenCalled();
    });
  },
);
