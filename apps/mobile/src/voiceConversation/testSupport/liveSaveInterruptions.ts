import { act, fireEvent, screen } from '@testing-library/react-native';
import { DeviceEventEmitter } from 'react-native';
import { emitFakeLiveSystemCall } from './fakeLiveCommonNative';
import type { LiveSaveCall } from './openLiveSaveCall';

export const press = (id: string) => fireEvent.press(screen.getByTestId(id));

type Phases = Pick<LiveSaveCall, 'callId' | 'transition'>;

/** The app leaves while CallKit keeps the call, so the call goes on. */
export const leaveForBackground = (call: Phases) =>
  act(async () => {
    emitFakeLiveSystemCall(call.callId, true);
    call.transition('background');
  });
export const returnFromBackground = (call: Phases) =>
  act(async () => call.transition('active'));

/** What happens right before the write of a save, and what the call may then
 * say. An ended or superseded save has no result to send. */
export type LiveSaveInterruptions<Call> = Record<
  string,
  readonly [
    interrupt: (call: Call) => Promise<unknown>,
    statuses: readonly string[],
  ]
>;

/** The interruptions that stop every save on a call the same way, for a save
 * asked under the challenge `first`. */
export const liveSaveInterruptions: LiveSaveInterruptions<
  Pick<LiveSaveCall, 'callId' | 'transition' | 'replaceChallenge'>
> = {
  muted: [() => press('voice-call-mute'), []],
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
  'another run': [async call => call.replaceChallenge('another-run'), []],
};
