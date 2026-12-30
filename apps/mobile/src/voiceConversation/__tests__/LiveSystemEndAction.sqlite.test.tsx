import { pairRows } from '../../../test-support/pairRows';
import {
  away,
  connected,
  emit,
  expectEnded,
  leave,
  move,
  nativeEnds,
} from '../testSupport/liveCallEndings';
import { callScreen, endedCall } from '../testSupport/endedCallText';

const intentional = { texts: [], actions: ['end'], mutedIcon: false };
const end = { reason: 'system_end_action' };
const phases = ['active', ...away] as const;

test.each(
  pairRows(phases, [false, true]).map(([phase, muted]) => ({ phase, muted })),
)(
  'owned system End preserves the Live transcript and ends without error ($phase, muted $muted)',
  ({ phase, muted }) =>
    connected(muted, async (call, lines) => {
      const prior = callScreen();
      if (phase !== 'active') await leave(call, phase);
      // An otherwise valid End naming a retired call is not authority.
      await emit('VoiceRealtimeInterrupted', call, {
        ...end,
        callId: 'retired-call',
      });
      expect(callScreen()).toEqual(prior);
      expect(call.native.stopRealtimeCall).not.toHaveBeenCalled();
      lines();
      await emit('VoiceRealtimeInterrupted', call, end);
      expect(callScreen()).toEqual(intentional);
      lines();
      await move(call, 'active');
      await call.rerender();
      expect(callScreen()).toEqual(intentional);
      lines();
      expect(call.native.stopRealtimeCall).toHaveBeenCalledTimes(1);
      expect(call.native.openLiveCall).toHaveBeenCalledTimes(1);
      // Delayed fault or duplicate End must not replace a settled owner.
      await nativeEnds(call);
      await emit('VoiceRealtimeInterrupted', call, end);
      expect(callScreen()).toEqual(intentional);
      lines();
      expect(call.native.stopRealtimeCall).toHaveBeenCalledTimes(1);
      expect(call.native.openLiveCall).toHaveBeenCalledTimes(1);
    }),
);

test.each([
  undefined,
  'deactivated',
  'reset',
  'timeout',
  'system_end',
  { type: 'system_end_action' },
])('non-authoritative Live end reason remains an error (%p)', reason =>
  connected(true, async (call, lines) => {
    await leave(call, 'background');
    await emit('VoiceRealtimeInterrupted', call, { reason });
    await expectEnded(call, lines);
    await emit('VoiceRealtimeInterrupted', call, end);
    await expectEnded(call, lines);
    expect(call.native.stopRealtimeCall).toHaveBeenCalledTimes(1);
  }),
);

test('a confirmed Live End does not hide an actual cleanup failure', () =>
  connected(false, async (call, lines) => {
    call.native.stopRealtimeCall.mockRejectedValueOnce(
      new Error('Synthetic release failure'),
    );
    await emit('VoiceRealtimeInterrupted', call, end);
    await expectEnded(call, lines);
    expect(call.native.openLiveCall).toHaveBeenCalledTimes(1);
  }));

test('a contradictory system End and route-change receipt is still a Live fault', () =>
  connected(false, async (call, lines) => {
    await emit('VoiceRealtimeInterrupted', call, {
      ...end,
      routeChanged: true,
    });
    await expectEnded(call, lines);
  }));

test('a Live End cannot replace a prior fault whose cleanup failed', () =>
  connected(true, async (call, lines) => {
    call.native.stopRealtimeCall.mockRejectedValueOnce(
      new Error('Synthetic release failure'),
    );
    await nativeEnds(call);
    expect(callScreen()).toEqual(endedCall);
    await emit('VoiceRealtimeInterrupted', call, end);
    await expectEnded(call, lines);
    expect(call.native.stopRealtimeCall).toHaveBeenCalledTimes(2);
  }));
