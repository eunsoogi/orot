import { act, screen } from '@testing-library/react-native';
import { DeviceEventEmitter } from 'react-native';
import type { AppStateStatus } from 'react-native';

export async function verifyStoppedLiveTranscript(
  callId: string,
  move: (phase: AppStateStatus) => void,
  native: {
    stopRealtimeCall: jest.Mock;
    openLiveCall: jest.Mock;
    resumeRealtimeCall: jest.Mock;
  },
) {
  const line = 'Synthetic answer before the call stopped';
  const emit = (text: string) =>
    DeviceEventEmitter.emit('VoiceRealtimeTranscript', {
      callId,
      itemId: 'response',
      role: 'assistant',
      text,
    });
  await act(async () => emit(line));
  const transcript = await screen.findByTestId('voice-transcript-line');
  expect(transcript).toHaveTextContent('비서: ' + line);
  const viewport = screen.getByTestId('voice-transcript-scroll');
  for (const phase of [
    'inactive',
    'active',
    'inactive',
    'background',
    'active',
  ] as const) {
    await act(async () => move(phase));
    await act(async () => emit('Late response'));
    expect(screen.getByTestId('voice-transcript-line')).toBe(transcript);
    expect(transcript).toHaveTextContent('비서: ' + line);
    expect(screen.getByTestId('voice-transcript-scroll')).toBe(viewport);
    expect(screen.getByTestId('voice-call-end')).toBeEnabled();
    expect(screen.queryByTestId('voice-call-resume')).toBeNull();
    expect(native.stopRealtimeCall).toHaveBeenCalledWith(callId);
    expect(native.stopRealtimeCall).toHaveBeenCalledTimes(1);
    expect(native.openLiveCall).toHaveBeenCalledTimes(1);
    expect(native.resumeRealtimeCall).not.toHaveBeenCalled();
  }
}
