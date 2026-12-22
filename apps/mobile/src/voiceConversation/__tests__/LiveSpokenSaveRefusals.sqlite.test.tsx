import { liveSpokenSaveCall } from '../testSupport/liveSpokenSaveCall';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { DeviceEventEmitter } from 'react-native';
import { conversationToolIds as ids } from '../../conversationTools/conversationToolDeclarations';
import { emitFakeLiveSystemCall } from '../testSupport/fakeLiveCommonNative';

type Call = Parameters<Parameters<typeof liveSpokenSaveCall>[0]>[0];
const tool = ids.currentStatement;
const statement = '저는 매일 아침에 삼십 분씩 걸어요.';
const request = `${statement} 이거 기억해 줘`;
const press = (id: string) => fireEvent.press(screen.getByTestId(id));
const approve = () => press('voice-action-save');
const saved = { tool, status: 'saved' };

/** What happens while the confirmation is on screen, and what the call may
 * then say. An ended or superseded save has no result to send. */
const interruptions: Record<
  string,
  readonly [
    interrupt: (call: Call) => Promise<unknown>,
    statuses: readonly string[],
  ]
> = {
  declined: [() => press('voice-action-cancel'), ['not_saved']],
  'left to the background': [
    async call => {
      await act(async () => {
        emitFakeLiveSystemCall(call.callId, true);
        call.transition('background');
      });
      await approve();
      await act(async () => call.transition('active'));
      await approve();
    },
    ['not_saved'],
  ],
  'call ended': [() => press('voice-call-end'), []],
  superseded: [
    call =>
      act(async () => {
        DeviceEventEmitter.emit('VoiceRealtimeCommonToolCancelled', {
          callId: call.callId,
          challengeId: 'first',
        });
      }),
    [],
  ],
  'the user kept talking': [
    async call => {
      await call.say(`${request}. 아니 잠깐만`);
      await approve();
    },
    [],
  ],
  'another run': [
    async call => {
      call.replaceChallenge('another-run');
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
