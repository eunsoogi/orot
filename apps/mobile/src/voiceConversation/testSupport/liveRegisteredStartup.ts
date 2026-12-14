import { mockAllowedLiveRead } from './liveResponsesProtectedFixture';
import { DeviceEventEmitter } from 'react-native';
import { act, screen, waitFor } from '@testing-library/react-native';
import {
  emitFakeLiveCommonBatch,
  type fakeLiveCommonNative,
} from './fakeLiveCommonNative';
import {
  assertNoLiveResult,
  assertSuccessorHealthResult,
} from './assertLiveTurnBoundary';
import type { LiveCommonRegistration } from '../nativeLiveCommonConversation';
export function emitStartupBatch(
  mode: string,
  callId: string,
  commonToolsRegistration: LiveCommonRegistration,
) {
  DeviceEventEmitter.emit('VoiceRealtimeState', {
    callId,
    phase: 'listening',
  });
  DeviceEventEmitter.emit('VoiceRealtimeCommonToolsReady', {
    callId,
    sessionId: 'native-session',
    socketEpoch: mode === 'replaced-socket' ? 'other-socket' : 'native-socket',
    registration:
      mode === 'wrong-ack'
        ? { ...commonToolsRegistration, manifestRevision: 'wrong' }
        : commonToolsRegistration,
  });
  emitFakeLiveCommonBatch(
    callId,
    commonToolsRegistration,
    'ch',
    undefined,
    mode === 'entry-socket' ? 'other-socket' : undefined,
  );
}

export async function assertBlockedLiveTurn(
  native: ReturnType<typeof fakeLiveCommonNative>,
  read: jest.Mock,
  review: jest.Mock,
  callId: string,
  registration: LiveCommonRegistration,
  advance: () => void,
) {
  await waitFor(() => expect(review).toHaveBeenCalledTimes(1));
  expect(read).not.toHaveBeenCalled();
  assertNoLiveResult(native);
  expect(screen.getByTestId('voice-call-end')).toBeVisible();
  await act(() => {
    advance();
    emitFakeLiveCommonBatch(callId, registration, 'successor');
  });
  await assertSuccessorHealthResult(native, callId);
  expect(native.closeLiveCall).not.toHaveBeenCalled();
  expect(native.stopRealtimeCall).not.toHaveBeenCalled();
  expect(native.openLiveCall).toHaveBeenCalledTimes(1);
}

export function setStartupReview(mockReview: jest.Mock, mode: string) {
  mockReview.mockReset().mockImplementation(mockAllowedLiveRead);
  if (mode === 'missing' || mode === 'unavailable')
    mockReview.mockImplementationOnce(async ({ current, request }) => ({
      status: mode,
      current,
      request,
    }));
}
