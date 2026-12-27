import { liveSpokenSaveCall } from '../testSupport/liveSpokenSaveCall';
import { act, screen, waitFor } from '@testing-library/react-native';
import { DeviceEventEmitter, type AppStateStatus } from 'react-native';
import { conversationToolIds as ids } from '../../conversationTools/conversationToolDeclarations';
import { t } from '../../i18n';
import { emitFakeLiveSystemCall } from '../testSupport/fakeLiveCommonEvents';
import { press } from '../testSupport/liveSaveInterruptions';
import { mockServices } from '../testSupport/mockLiveSaveServices';

type Call = Parameters<Parameters<typeof liveSpokenSaveCall>[0]>[0];
const statement = '저는 매일 아침에 삼십 분씩 걸어요.';

const emit = (event: string, { callId }: Call, fields = {}) =>
  act(async () => DeviceEventEmitter.emit(event, { callId, ...fields }));
const move = (call: Call, phase: AppStateStatus) =>
  act(async () => call.transition(phase));

/** A muted call whose app was left. */
async function mutedAway(run: (call: Call) => Promise<void>) {
  await liveSpokenSaveCall(async call => {
    await act(async () => emitFakeLiveSystemCall(call.callId, true));
    await call.say('질문');
    await press('voice-call-mute');
    await move(call, 'inactive');
    await move(call, 'background');
    await run(call);
  });
}

/** Native lifted the mute after a press on the system call screen. */
async function released(call: Call) {
  await emit('VoiceRealtimeResumed', call);
  await emit('VoiceRealtimeState', call, { phase: 'listening' });
}

test('a release on the system call screen shows on return, with the same lines', () =>
  mutedAway(async call => {
    const lines = screen.getAllByTestId('voice-transcript-line');
    await released(call);
    await call.rerender();
    await move(call, 'active');
    expect(screen.getAllByTestId('voice-transcript-line')).toEqual(lines);
    expect(screen.queryByText(t('ragConversation.voice.muted'))).toBeNull();
    expect(screen.getByTestId('voice-call-mute')).toBeEnabled();
    // The app itself asked for nothing.
    expect(call.native.resumeRealtimeCall).not.toHaveBeenCalled();
    expect(call.native.stopRealtimeCall).not.toHaveBeenCalled();
  }));

test('tools run again in the background only after the release', () =>
  mutedAway(async call => {
    const ask = async (challenge: string) => {
      await call.say(`${statement} 이거 기억해 줘`, 'observed-' + challenge);
      await call.ask(ids.currentStatement, { statement }, challenge);
    };
    await ask('while-muted');
    expect(call.results()).toEqual([]);
    await released(call);
    await ask('after-the-release');
    // As on a call that was never muted: a save cannot be confirmed while away.
    await waitFor(() =>
      expect(call.results()).toEqual([
        { tool: ids.currentStatement, status: 'not_saved' },
      ]),
    );
    await move(call, 'active');
    await ask('back-in-front');
    await call.confirmation(statement);
  }));

const endings: Record<string, (call: Call) => unknown> = {
  'the consent is withdrawn': call => call.withdrawConsent(),
  'the voice settings change': () =>
    [...mockServices.settingsListeners].forEach(changed => changed()),
  'another model is selected': call => call.rerender(2),
};

test.each(Object.keys(endings))('a released call ends: %s', ending =>
  mutedAway(async call => {
    await released(call);
    await act(async () => {
      await endings[ending]!(call);
    });
    expect(call.native.stopRealtimeCall).toHaveBeenCalledTimes(1);
  }),
);
