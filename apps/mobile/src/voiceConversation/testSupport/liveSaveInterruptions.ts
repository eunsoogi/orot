import { act, fireEvent, screen } from '@testing-library/react-native';
import { DeviceEventEmitter } from 'react-native';
import { emitFakeLiveSystemCall } from './fakeLiveCommonNative';
import type { LiveSaveCall } from './openLiveSaveCall';

export const press = (id: string) => fireEvent.press(screen.getByTestId(id));
export const approve = () => press('voice-action-save');

type Phases = Pick<LiveSaveCall, 'callId' | 'transition'>;

/** The app leaves while CallKit keeps the call, so the call goes on. */
export const leaveForBackground = (call: Phases) =>
  act(async () => {
    emitFakeLiveSystemCall(call.callId, true);
    call.transition('background');
  });
export const returnFromBackground = (call: Phases) =>
  act(async () => call.transition('active'));

/** What happens while the confirmation is on screen, and what the call may
 * then say. An ended or superseded save has no result to send. */
export type LiveSaveInterruptions<Call> = Record<
  string,
  readonly [
    interrupt: (call: Call) => Promise<unknown>,
    statuses: readonly string[],
  ]
>;

/** The interruptions that every save on a call refuses the same way, for a
 * save asked under the challenge `first`. */
export const liveSaveInterruptions: LiveSaveInterruptions<
  Pick<LiveSaveCall, 'callId' | 'transition' | 'replaceChallenge'>
> = {
  declined: [() => press('voice-action-cancel'), ['not_saved']],
  'declined after the background': [
    async call => {
      await leaveForBackground(call);
      // Nobody can decide while the app is away, not even with a late press.
      await approve();
      await returnFromBackground(call);
      await press('voice-action-cancel');
    },
    ['not_saved'],
  ],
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
  'another run': [
    async call => {
      call.replaceChallenge('another-run');
      await approve();
    },
    [],
  ],
};
