import { liveSpokenSaveCall } from '../testSupport/liveSpokenSaveCall';
import { act, screen, waitFor } from '@testing-library/react-native';
import { conversationToolIds as ids } from '../../conversationTools/conversationToolDeclarations';
import { emitFakeLiveSystemCall } from '../testSupport/fakeLiveCommonNative';
import {
  approve,
  liveSaveInterruptions,
  press,
  type LiveSaveInterruptions,
} from '../testSupport/liveSaveInterruptions';
import { cancelFakeLiveChallenge } from '../testSupport/muteAndResumeLiveCall';

type Call = Parameters<Parameters<typeof liveSpokenSaveCall>[0]>[0];
const tool = ids.currentStatement;
const statement = '저는 매일 아침에 삼십 분씩 걸어요.';
const request = `${statement} 이거 기억해 줘`;
const saved = { tool, status: 'saved' };

const interruptions: LiveSaveInterruptions<Call> = {
  ...liveSaveInterruptions,
  'the user kept talking': [
    async call => {
      await call.say(`${request}. 아니 잠깐만`);
      await approve();
    },
    [],
  ],
  'another conversation': [
    async call => {
      call.openAnotherConversation();
      await approve();
    },
    [],
  ],
};

test.each(Object.keys(interruptions))(
  'leaves nothing saved and claims nothing: %s',
  async reason => {
    const [interrupt, statuses] = interruptions[reason]!;
    await liveSpokenSaveCall(async call => {
      await call.say(request);
      await call.ask(tool, { statement }, 'first');
      await call.confirmation(statement);
      await interrupt(call);
      await waitFor(() =>
        expect(call.results()).toEqual(
          statuses.map(status => ({ tool, status })),
        ),
      );
      await waitFor(() =>
        expect(screen.queryByTestId('voice-action-save')).toBeNull(),
      );
      expect(call.writes).toEqual([]);
      expect(await call.saved()).toEqual([]);
    });
  },
);

test('a background call declines without asking', async () => {
  await liveSpokenSaveCall(async call => {
    await call.say(request);
    await act(async () => {
      emitFakeLiveSystemCall(call.callId, true);
      call.transition('background');
    });
    await call.ask(tool, { statement }, 'first');
    await waitFor(() =>
      expect(call.results()).toEqual([{ tool, status: 'not_saved' }]),
    );
    await act(async () => call.transition('active'));
    expect(screen.queryByTestId('voice-action-save')).toBeNull();
    expect(call.writes).toEqual([]);
  });
});

test('a repeated or late event of a finished save writes nothing again', async () => {
  await liveSpokenSaveCall(async call => {
    await call.say(request);
    await call.ask(tool, { statement }, 'first');
    await call.confirmation(statement);
    await approve();
    await waitFor(() => expect(call.results()).toEqual([saved]));
    // The same native event again, then a new event for the same words.
    await call.ask(tool, { statement }, 'first');
    expect(screen.queryByTestId('voice-action-save')).toBeNull();
    expect(call.writes).toHaveLength(1);
    await call.ask(ids.statedMemory, { userMessage: statement }, 'second');
    await call.confirmation(statement);
    await approve();
    await waitFor(() =>
      expect(call.results()).toEqual([
        saved,
        { tool: ids.statedMemory, status: 'saved' },
      ]),
    );
    expect((await call.saved()).map(entry => entry.text)).toEqual([statement]);
    // After the call closes, no event can start another save.
    await press('voice-call-end');
    await call.ask(tool, { statement }, 'third');
    expect(call.results()).toHaveLength(2);
    expect(await call.saved()).toHaveLength(1);
  });
});

test('a write without a receipt is reported as unknown and never repeated on the call', async () => {
  await liveSpokenSaveCall(async call => {
    call.loseNextReceipt();
    await call.say(request);
    await call.ask(tool, { statement }, 'first');
    await call.confirmation(statement);
    await approve();
    const unknown = { tool, status: 'unknown' };
    await waitFor(() => expect(call.results()).toEqual([unknown]));
    await call.ask(tool, { statement }, 'second');
    await waitFor(() => expect(call.results()).toEqual([unknown, unknown]));
    expect(screen.queryByTestId('voice-action-save')).toBeNull();
    expect(call.writes).toHaveLength(1);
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
      await call.ask(tool, { statement }, 'first');
      await call.confirmation(statement);
      await approve();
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
      expect(call.writes).toHaveLength(1);
      expect((await call.saved()).map(entry => entry.text)).toEqual([
        statement,
      ]);
      expect(call.native.closeLiveCall).not.toHaveBeenCalled();
    });
  },
);
