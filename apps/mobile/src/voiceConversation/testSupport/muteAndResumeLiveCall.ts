import { act, fireEvent, screen } from '@testing-library/react-native';
import { DeviceEventEmitter } from 'react-native';
import type { fakeLiveCommonNative } from './fakeLiveCommonNative';
import { t } from '../../i18n';

/** Mirror native retiring one tool challenge without issuing a call-end event. */
export function cancelFakeLiveChallenge(callId: string, challengeId: string) {
  DeviceEventEmitter.emit('VoiceRealtimeCommonToolCancelled', {
    callId,
    challengeId,
  });
}

/** Mute a mounted call while native owns an unfinished tool challenge. */
export async function muteAndResumeLiveCall(
  bridge: ReturnType<typeof fakeLiveCommonNative>,
  callId: string,
  readSignal: () => AbortSignal | undefined,
) {
  bridge.pauseRealtimeCall.mockResolvedValue(undefined);
  bridge.resumeRealtimeCall.mockResolvedValue(undefined);
  await fireEvent.press(screen.getByTestId('voice-call-mute'));
  expect(bridge.pauseRealtimeCall).toHaveBeenCalledWith(callId);
  expect(readSignal()?.aborted).toBe(true);
  const resume = await screen.findByTestId('voice-call-resume');
  // A stale listening event cannot unmute the mounted call or revive its tool.
  await act(() => {
    cancelFakeLiveChallenge(callId, 'current');
    DeviceEventEmitter.emit('VoiceRealtimeState', {
      callId,
      phase: 'listening',
    });
  });
  expect(screen.getByText(t('ragConversation.voice.muted'))).toBeVisible();
  expect(resume).toBeVisible();
  await fireEvent.press(resume);
  expect(bridge.resumeRealtimeCall).toHaveBeenCalledWith(callId);
  // The resume command alone is not a listening receipt from native audio.
  expect(
    screen.getByText(t('ragConversation.voice.authorizing')),
  ).toBeVisible();
  expect(
    screen.queryByText(t('ragConversation.voice.listeningAutomatically')),
  ).toBeNull();
}
