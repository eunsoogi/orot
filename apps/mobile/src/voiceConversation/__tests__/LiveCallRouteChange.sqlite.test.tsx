import { liveSpokenSaveCall } from '../testSupport/liveSpokenSaveCall';
import { act, screen } from '@testing-library/react-native';
import { DeviceEventEmitter, type AppStateStatus } from 'react-native';
import { t } from '../../i18n';
import { emitFakeLiveSystemCall } from '../testSupport/fakeLiveCommonEvents';
import { press } from '../testSupport/liveSaveInterruptions';
import '../testSupport/mockLiveSaveServices';

/** What is left on screen and asked of native after the audio route changed. */
async function afterRouteChange(muted: boolean, phases: AppStateStatus[]) {
  let left: unknown;
  await liveSpokenSaveCall(async call => {
    const { callId, native } = call;
    await act(async () => emitFakeLiveSystemCall(callId, true));
    await call.say('질문');
    if (muted) await press('voice-call-mute');
    for (const phase of phases) await act(async () => call.transition(phase));
    await act(async () =>
      DeviceEventEmitter.emit('VoiceRealtimeInterrupted', {
        callId,
        routeChanged: true,
      }),
    );
    await act(async () => call.transition('active'));
    expect(screen.getByTestId('voice-transcript-line')).toHaveTextContent(
      '나: 질문',
    );
    expect(native.stopRealtimeCall).toHaveBeenCalledWith(callId);
    left = {
      error: screen.queryAllByText(t('ragConversation.voice.error')).length > 0,
      controls: ['mute', 'resume'].map(
        name => screen.queryByTestId(`voice-call-${name}`) !== null,
      ),
      ended: native.stopRealtimeCall.mock.calls.length,
      closed: native.closeLiveCall.mock.calls.length,
      reopened: native.resumeRealtimeCall.mock.calls.length,
      saved: await call.saved(),
    };
  });
  return left;
}

const phases: Record<string, AppStateStatus[]> = {
  'in front': [],
  inactive: ['inactive'],
  'in the background': ['inactive', 'background'],
};

test.each(Object.keys(phases))(
  'a changed audio route ends a muted call as any other: %s',
  async where => {
    const other = await afterRouteChange(false, phases[where]!);
    expect(other).toMatchObject({ error: true, ended: 1, reopened: 0 });
    expect(await afterRouteChange(true, phases[where]!)).toEqual(other);
  },
);
