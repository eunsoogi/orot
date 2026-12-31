import { pairRows } from '../../../test-support/pairRows';
import {
  away,
  connected,
  emit,
  expectEnded,
  leave,
  loseRoute,
  move,
  nativeEnds,
  releaseFails,
  type Step,
} from '../testSupport/liveCallEndings';
import { act } from '@testing-library/react-native';
import { callScreen, endedCall, mutedCall } from '../testSupport/endedCallText';
import { emitFakeLiveSystemCall } from '../testSupport/fakeLiveCommonEvents';

const endings: Record<string, Step> = {
  'native ends it': nativeEnds,
  'native ends it after a lock': async call => {
    await act(async () => call.lock());
    await nativeEnds(call);
  },
  'the audio route changed': call =>
    emit('VoiceRealtimeInterrupted', call, { routeChanged: true }),
  'its release fails': releaseFails,
  'the route no longer owns it': loseRoute,
  'another conversation owns the screen': call => {
    call.openAnotherConversation();
    return call.rerender();
  },
  'its system call is gone': async call => {
    await act(async () => emitFakeLiveSystemCall(call.callId, false));
    await call.rerender();
  },
};
const rows = [
  ...pairRows(
    Object.keys(endings),
    away.flatMap(phase => [true, false].map(isMuted => ({ phase, isMuted }))),
  ).map(([name, row]) => ({ name, ...row })),
  // Only this row shows that the end of the system call reaches a muted call.
  { name: 'its system call is gone', phase: 'background', isMuted: true },
] as const;

test.each(rows)(
  'a call that ends while the app is $phase: $name, muted $isMuted',
  ({ name, phase, isMuted }) =>
    connected(isMuted, async (call, line) => {
      await leave(call, phase);
      await endings[name]!(call);
      await expectEnded(call, line);
    }),
);

test.each(away.flatMap(phase => [true, false].map(m => [phase, m] as const)))(
  'the ending arrives before the app is %s, muted %s',
  (phase, isMuted) =>
    connected(isMuted, async (call, line) => {
      await nativeEnds(call);
      await leave(call, phase);
      await expectEnded(call, line);
    }),
);

test.each(away)('a call muted on the system call screen ends: %s', phase =>
  connected(false, async (call, line) => {
    await leave(call, phase);
    await emit('VoiceRealtimePaused', call);
    expect(callScreen()).toEqual(mutedCall);
    await nativeEnds(call);
    await expectEnded(call, line);
  }),
);

test.each([true, false])(
  'a return that opens another screen ends the call, muted %s',
  isMuted =>
    connected(isMuted, async (call, line) => {
      await leave(call, 'background');
      await move(call, 'active');
      await loseRoute(call);
      await expectEnded(call, line);
    }),
);

test.each([true, false])(
  'an error on screen stays while the app is left and its audio is released, muted %s',
  isMuted =>
    connected(isMuted, async (call, line) => {
      await releaseFails(call);
      expect(callScreen()).toEqual(endedCall);
      // The first retry fails too, and the second is still under way on screen.
      let release!: () => void;
      call.native.stopRealtimeCall
        .mockRejectedValueOnce(new Error('Synthetic release failure'))
        .mockImplementationOnce(() => new Promise(done => (release = done)));
      await move(call, 'inactive');
      expect(callScreen()).toEqual(endedCall);
      await move(call, 'background');
      expect(call.native.stopRealtimeCall).toHaveBeenCalledTimes(3);
      expect(callScreen()).toEqual(endedCall);
      await act(async () => release());
      await expectEnded(call, line);
      expect(call.native.stopRealtimeCall).toHaveBeenCalledTimes(3);
    }),
);
