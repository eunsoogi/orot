import { liveSpokenSaveCall } from './liveSpokenSaveCall';
import { act, screen } from '@testing-library/react-native';
import { DeviceEventEmitter, type AppStateStatus } from 'react-native';
import { callScreen, endedCall } from './endedCallText';
import {
  emitFakeLiveCaption,
  emitFakeLiveSystemCall,
} from './fakeLiveCommonEvents';
import { press } from './liveSaveInterruptions';
import './mockLiveSaveServices';

/** Mounted Live calls that end, over the shipping entry and a fake native port.
 * The route is the caller's, so a test can take the call's screen away. */
const mockRoute = { owned: true };
jest.mock('./LiveEntryWithStockVisibility', () => {
  const { createElement } = require('react');
  const actual = jest.requireActual('./LiveEntryWithStockVisibility');
  return {
    LiveEntryWithStockVisibility: (props: object) =>
      createElement(actual.LiveEntryWithStockVisibility, {
        ...props,
        isEntryCurrent: () => mockRoute.owned,
      }),
  };
});

export type Call = Parameters<Parameters<typeof liveSpokenSaveCall>[0]>[0];
export type Step = (call: Call) => Promise<unknown>;
export type Away = 'inactive' | 'background';
export const away: Away[] = ['inactive', 'background'];

export const emit = (event: string, { callId }: Call, fields = {}) =>
  act(async () => DeviceEventEmitter.emit(event, { callId, ...fields }));
export const move = (call: Call, phase: AppStateStatus) =>
  act(async () => call.transition(phase));
/** iOS reports inactive on the way to the background. */
export async function leave(call: Call, phase: Away) {
  await move(call, 'inactive');
  if (phase === 'background') await move(call, phase);
}
export const nativeEnds: Step = call => emit('VoiceRealtimeInterrupted', call);
export const releaseFails: Step = call => {
  call.native.stopRealtimeCall.mockRejectedValueOnce(
    new Error('Synthetic release failure'),
  );
  return nativeEnds(call);
};
export const loseRoute: Step = call => {
  mockRoute.owned = false;
  return call.rerender();
};

beforeEach(() => {
  mockRoute.owned = true;
});

/** A connected call with two lines on screen, muted or not. */
export const connected = (
  isMuted: boolean,
  run: (call: Call, line: () => void) => Promise<void>,
) =>
  liveSpokenSaveCall(async call => {
    await act(async () => emitFakeLiveSystemCall(call.callId, true));
    await call.say('질문');
    await act(async () =>
      emitFakeLiveCaption(call.callId, 'assistant', 'Synthetic answer'),
    );
    if (isMuted) await press('voice-call-mute');
    const lines = screen.getAllByTestId('voice-transcript-line');
    expect(lines).toHaveLength(2);
    await run(call, () =>
      expect(screen.getAllByTestId('voice-transcript-line')).toEqual(lines),
    );
  });

/** The ended state holds right away, after the return and after any later render. */
export async function expectEnded(call: Call, line: () => void = () => {}) {
  expect(callScreen()).toEqual(endedCall);
  line();
  await move(call, 'active');
  await call.rerender();
  expect(callScreen()).toEqual(endedCall);
  line();
}
