import { waitFor } from '@testing-library/react-native';
import type { AppStateStatus } from 'react-native';
import { callScreen, endedCall, mutedCall } from './endedCallText';
import { press } from './liveSaveInterruptions';

const end = { reason: 'system_end_action' };
const intentional = { texts: [], actions: ['end'], mutedIcon: false };

type LocalCall = {
  native: {
    openCall: jest.Mock<Promise<void>, [string, string]>;
    stopCall: jest.Mock<Promise<void>, []>;
  };
  nativeEnds(fields?: object): Promise<unknown>;
  move(phase: AppStateStatus): Promise<unknown>;
  rerender(): Promise<unknown>;
  systemActive(callId: string): Promise<unknown>;
  lines(): readonly unknown[];
};

async function leave(call: LocalCall, phase: AppStateStatus) {
  if (phase !== 'active') await call.move('inactive');
  if (phase === 'background') await call.move('background');
}

export function registerLocalSystemEndActionTests(
  localCall: () => Promise<LocalCall>,
) {
  test.each(['active', 'inactive', 'background'] as const)(
    'owned system End preserves the local transcript and ends without error (%s)',
    async phase => {
      const call = await localCall();
      const lines = call.lines();
      const prior = callScreen();
      await leave(call, phase);
      await call.nativeEnds({ ...end, callId: 'retired-call' });
      expect(callScreen()).toEqual(prior);
      expect(call.native.stopCall).not.toHaveBeenCalled();
      await call.nativeEnds(end);
      expect(callScreen()).toEqual(intentional);
      expect(call.lines()).toEqual(lines);
      await call.move('active');
      await call.rerender();
      expect(callScreen()).toEqual(intentional);
      expect(call.lines()).toEqual(lines);
      await call.nativeEnds();
      await call.nativeEnds(end);
      expect(callScreen()).toEqual(intentional);
      expect(call.lines()).toEqual(lines);
      expect(call.native.stopCall).toHaveBeenCalledTimes(1);
      expect(call.native.openCall).toHaveBeenCalledTimes(1);
    },
  );

  test.each([
    undefined,
    'deactivated',
    'reset',
    'timeout',
    { type: 'system_end_action' },
  ])(
    'non-authoritative local end reason remains an error (%p)',
    async reason => {
      const call = await localCall();
      const lines = call.lines();
      await leave(call, 'background');
      await call.nativeEnds({ reason });
      expect(callScreen()).toEqual(endedCall);
      await call.move('active');
      await call.rerender();
      await call.nativeEnds(end);
      expect(callScreen()).toEqual(endedCall);
      expect(call.lines()).toEqual(lines);
      expect(call.native.stopCall).toHaveBeenCalledTimes(1);
    },
  );

  test('local mute has retired its original native call; only a resumed owned call accepts End', async () => {
    const call = await localCall();
    const lines = call.lines();
    await press('voice-call-mute');
    expect(callScreen()).toEqual(mutedCall);
    await leave(call, 'background');
    await call.nativeEnds(end);
    expect(callScreen()).toEqual(mutedCall);
    await call.move('active');
    await press('voice-call-resume');
    await waitFor(() => expect(call.native.openCall).toHaveBeenCalledTimes(2));
    const next = call.native.openCall.mock.calls[1]![0];
    await call.systemActive(next);
    await call.nativeEnds(end);
    expect(callScreen().actions).toContain('mute');
    await call.nativeEnds({ ...end, callId: next });
    expect(callScreen()).toEqual(intentional);
    expect(call.lines()).toEqual(lines);
    expect(call.native.stopCall).toHaveBeenCalledTimes(2);
  });

  test('a confirmed local End does not hide an actual cleanup failure', async () => {
    const call = await localCall();
    const lines = call.lines();
    call.native.stopCall.mockRejectedValueOnce(
      new Error('Synthetic release failure'),
    );
    await call.nativeEnds(end);
    expect(callScreen()).toEqual(endedCall);
    expect(call.lines()).toEqual(lines);
    expect(call.native.openCall).toHaveBeenCalledTimes(1);
  });
  test('a contradictory route-change receipt is still a local fault', async () => {
    const call = await localCall();
    const lines = call.lines();
    await call.nativeEnds({ ...end, routeChanged: true });
    expect(callScreen()).toEqual(endedCall);
    expect(call.lines()).toEqual(lines);
  });

  test('a local End cannot replace a prior fault whose cleanup failed', async () => {
    const call = await localCall();
    const lines = call.lines();
    call.native.stopCall.mockRejectedValueOnce(
      new Error('Synthetic release failure'),
    );
    await call.nativeEnds();
    expect(callScreen()).toEqual(endedCall);
    await call.nativeEnds(end);
    expect(callScreen()).toEqual(endedCall);
    expect(call.lines()).toEqual(lines);
    expect(call.native.stopCall).toHaveBeenCalledTimes(2);
  });
}
