import { act, fireEvent, screen } from '@testing-library/react-native';
import type { fakeLiveCommonNative } from './fakeLiveCommonNative';

/** Mute a mounted call while native owns an unfinished tool challenge. */
export async function muteAndResumeLiveCall(
  bridge: ReturnType<typeof fakeLiveCommonNative>,
  callId: string,
  readSignal: () => AbortSignal | undefined,
  cancel: (challengeId: string) => void,
) {
  bridge.pauseRealtimeCall.mockResolvedValue(undefined);
  bridge.resumeRealtimeCall.mockResolvedValue(undefined);
  await fireEvent.press(screen.getByTestId('voice-call-mute'));
  expect(bridge.pauseRealtimeCall).toHaveBeenCalledWith(callId);
  expect(readSignal()?.aborted).toBe(true);
  const resume = await screen.findByTestId('voice-call-resume');
  // Native retirement during mute must leave the existing call resumable.
  await act(() => cancel('current'));
  expect(resume).toBeVisible();
  await fireEvent.press(resume);
  expect(bridge.resumeRealtimeCall).toHaveBeenCalledWith(callId);
}
