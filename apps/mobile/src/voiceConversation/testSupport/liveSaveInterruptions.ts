import { act, fireEvent, screen } from '@testing-library/react-native';
import { DeviceEventEmitter } from 'react-native';
import { emitFakeLiveSystemCall } from './fakeLiveCommonNative';
import type { liveStoredSaveCall } from './liveStoredSaveCall';

type LiveSaveCall = Parameters<Parameters<typeof liveStoredSaveCall>[1]>[0];

export const press = (id: string) => fireEvent.press(screen.getByTestId(id));
export const approve = () => press('voice-action-save');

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
  'left to the background': [
    async call => {
      await act(async () => {
        emitFakeLiveSystemCall(call.callId, true);
        call.transition('background');
      });
      await approve();
      await act(async () => call.transition('active'));
      await approve();
    },
    ['not_saved'],
  ],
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
