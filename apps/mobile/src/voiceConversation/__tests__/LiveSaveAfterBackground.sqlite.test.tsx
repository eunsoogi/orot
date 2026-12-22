import { liveSpokenSaveCall } from '../testSupport/liveSpokenSaveCall';
import { liveStoredSaveCall } from '../testSupport/liveStoredSaveCall';
import {
  questionAndAnswer,
  savedTexts,
  spoken,
  withCall,
  type Call as HeardCall,
} from '../testSupport/spokenAnswerCall';
import { act, screen, waitFor } from '@testing-library/react-native';
import { DeviceEventEmitter } from 'react-native';
import { conversationToolIds as ids } from '../../conversationTools/conversationToolDeclarations';
import { generatedSaveDeclarations } from '../../conversationTools/generatedSaveDeclarations';
import { mockDevice } from '../../storage/testSupport/mockStoredSaveServices';
import { emitFakeLiveSystemCall } from '../testSupport/fakeLiveCommonNative';
import {
  approve,
  leaveForBackground,
  press,
  returnFromBackground,
} from '../testSupport/liveSaveInterruptions';

const tools = generatedSaveDeclarations.map(({ name }) => name);
const spokenTool = ids.currentStatement;
const statement = '저는 매일 아침에 삼십 분씩 걸어요.';
const request = `${statement} 이거 기억해 줘`;
type Spoken = Parameters<Parameters<typeof liveSpokenSaveCall>[0]>[0];
type Stored = Parameters<Parameters<typeof liveStoredSaveCall>[1]>[0];

const notice = () => screen.queryByTestId('voice-save-notice');
const settles = (call: Pick<Spoken, 'results'>, tool: string, status: string) =>
  waitFor(() => expect(call.results()).toEqual([{ tool, status }]));
const askSpoken = async (call: Spoken) => {
  await call.say(request);
  await call.ask(spokenTool, { statement }, 'first');
  await call.confirmation(statement);
};

test('the same confirmation saves the spoken words once after the return', async () => {
  await liveSpokenSaveCall(async call => {
    await askSpoken(call);
    const shown = screen.getByText(statement);
    // More than one trip, and a press nobody could have made on screen.
    for (let trip = 0; trip < 2; trip++) {
      await leaveForBackground(call);
      expect(screen.getByText(statement)).toBe(shown);
      await approve();
      expect(call.writes).toEqual([]);
      expect(call.results()).toEqual([]);
      await returnFromBackground(call);
    }
    expect(screen.getByText(statement)).toBe(shown);
    expect(call.writes).toEqual([]);
    await approve();
    await settles(call, spokenTool, 'saved');
    expect(call.writes).toHaveLength(1);
    expect((await call.saved()).map(entry => entry.text)).toEqual([statement]);
    expect(screen.queryByTestId('voice-action-save')).toBeNull();
    expect(notice()).toBeNull();
  });
});

test.each(tools)(
  'the same confirmation saves the stored original once after the return: %s',
  async tool => {
    await liveStoredSaveCall(tool, async call => {
      await call.ask('first');
      await call.confirmation();
      await leaveForBackground(call);
      await approve();
      expect(await call.original.saved()).toEqual([]);
      expect(call.results()).toEqual([]);
      await returnFromBackground(call);
      expect(await call.original.saved()).toEqual([]);
      await approve();
      await settles(call, tool, 'saved');
      expect(await call.original.saved()).toEqual([call.original.id]);
      expect(notice()).toBeNull();
    });
  },
);

const changes: Record<string, (call: Stored) => unknown> = {
  'another session': call => call.setLease({ id: 'foreign', version: 0 }),
  'another saved lease': call =>
    call.setLease({ ...call.original.session, version: 1 }),
  'a session changed in storage': call => call.original.expireSession(),
  'a changed original': call => call.original.change(),
};

describe.each(Object.keys(changes))('%s while the app was away', change => {
  test.each(tools)('saves nothing and says so: %s', async tool => {
    await liveStoredSaveCall(tool, async call => {
      await call.ask('first');
      await call.confirmation();
      await leaveForBackground(call);
      await changes[change]!(call);
      await returnFromBackground(call);
      await approve();
      await settles(call, tool, 'not_saved');
      expect(await call.original.saved()).toEqual([]);
    });
  });
});

test.each(['lease', 'storage'] as const)(
  'spoken words of a conversation whose session changed are not saved: %s',
  async change => {
    await liveSpokenSaveCall(async call => {
      // The conversation already has a saved session when the save is asked.
      await askSpoken(call);
      await approve();
      await settles(call, spokenTool, 'saved');
      const other = '저는 매일 저녁에 책을 읽어요.';
      await call.say(other, 'observed-3');
      await call.ask(spokenTool, { statement: other }, 'second');
      await call.confirmation(other);
      await leaveForBackground(call);
      if (change === 'lease') await call.renewLease();
      else await call.expireSession();
      await returnFromBackground(call);
      await approve();
      await waitFor(() =>
        expect(call.results()[1]).toEqual({
          tool: spokenTool,
          status: 'not_saved',
        }),
      );
      expect(call.writes).toHaveLength(1);
      expect(await call.saved()).toHaveLength(1);
    });
  },
);

const heardOutcomes: Record<
  string,
  readonly [change: (call: HeardCall) => unknown, saved: readonly string[]]
> = {
  'the same conversation': [() => undefined, [spoken]],
  'another saved lease': [
    call => call.setLease({ ...call.original.session, version: 1 }),
    [],
  ],
};

test.each(Object.keys(heardOutcomes))(
  'an answer heard on the call is decided after the return: %s',
  reason =>
    withCall(async (call, captions) => {
      const [change, saved] = heardOutcomes[reason]!;
      await questionAndAnswer(captions);
      await call.ask('first');
      const shown = await screen.findByText(spoken);
      await leaveForBackground(call);
      await approve();
      expect(call.results()).toEqual([]);
      expect(await savedTexts(call)).toEqual([]);
      await change(call);
      await returnFromBackground(call);
      expect(screen.getByText(spoken)).toBe(shown);
      await approve();
      await settles(call, ids.answer, saved.length ? 'saved' : 'not_saved');
      expect(await savedTexts(call)).toEqual(saved);
    }),
);

const endings: Record<string, (call: Spoken) => Promise<unknown>> = {
  'the call ended': call =>
    act(async () => emitFakeLiveSystemCall(call.callId, false)),
  'the device locked': call => act(async () => call.lock()),
  'the request was superseded': call =>
    act(async () => {
      DeviceEventEmitter.emit('VoiceRealtimeCommonToolCancelled', {
        callId: call.callId,
        challengeId: 'first',
      });
    }),
};

test.each(Object.keys(endings))(
  'the screen says nothing was saved when the call can no longer say it: %s',
  async ending => {
    await liveSpokenSaveCall(async call => {
      await askSpoken(call);
      await leaveForBackground(call);
      await endings[ending]!(call);
      await returnFromBackground(call);
      await waitFor(() => expect(notice()).toBeTruthy());
      expect(screen.queryByTestId('voice-action-save')).toBeNull();
      expect(call.results()).toEqual([]);
      expect(call.writes).toEqual([]);
      await press('voice-save-notice-close');
      expect(notice()).toBeNull();
    });
  },
);

test('a press that the call no longer owns says on screen that nothing was saved', async () => {
  await liveSpokenSaveCall(async call => {
    await askSpoken(call);
    await leaveForBackground(call);
    call.replaceChallenge('another-run');
    await returnFromBackground(call);
    await approve();
    await waitFor(() => expect(notice()).toBeTruthy());
    expect(call.results()).toEqual([]);
    expect(call.writes).toEqual([]);
  });
});

test('leaving after the press ends that decision, even after a quick return', async () => {
  await liveSpokenSaveCall(async call => {
    await askSpoken(call);
    let release!: (available: boolean) => void;
    mockDevice.protection.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          release = resolve;
        }),
    );
    await approve();
    await leaveForBackground(call);
    await returnFromBackground(call);
    await act(async () => release(true));
    await settles(call, spokenTool, 'not_saved');
    expect(call.writes).toEqual([]);
    expect(await call.saved()).toEqual([]);
  });
});
