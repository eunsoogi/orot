import { act, render, screen, waitFor } from '@testing-library/react-native';
import { notifyWorkoutImportCommitted } from '../../healthkit/workoutImportEvents';
import { OverviewWorkoutHeartRateCard } from './OverviewWorkoutHeartRateCard';
import { setup } from './testSupport/overviewWorkoutCardHarness';

jest.mock('../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));
const result = () => screen.getByTestId('overview-workout-heart-rate-result');

test('the first workout read asks no app-side protection sample', async () => {
  const lane = await setup();
  const probe = lane.holdFirstProtectionProbe();
  try {
    const view = await render(
      <OverviewWorkoutHeartRateCard active width={302} />,
    );
    await waitFor(() => expect(result()).toHaveTextContent('120 BPM'));
    expect(probe.probes()).toBe(0);
    expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
    expect(lane.requestReadAuthorizations).not.toHaveBeenCalled();
    await view.unmount();
  } finally {
    probe.release(true);
    lane.close();
  }
});

test.each(['same scope', 'owner replaced', 'protection revoked'] as const)(
  'a writer invalidating the epoch during the native read: %s',
  async outcome => {
    const lane = await setup();
    const held = lane.holdNativeQuery();
    try {
      const view = await render(
        <OverviewWorkoutHeartRateCard active width={302} />,
      );
      await held.entered;
      await act(async () => {
        const writer = await lane.holdStartupWriter();
        await writer.release();
        if (outcome === 'owner replaced') lane.replaceOwner();
        // A lock notification is not a source change and is ignored.
        if (outcome === 'protection revoked') lane.revoke();
        held.release(true);
      });
      if (outcome === 'owner replaced') {
        await waitFor(() =>
          expect(result()).toHaveTextContent(/심박수를 확인할 수 없어요/),
        );
        expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
      } else {
        await waitFor(() => expect(result()).toHaveTextContent('120 BPM'));
      }
      expect(lane.requestReadAuthorizations).not.toHaveBeenCalled();
      await view.unmount();
    } finally {
      held.release(true);
      lane.close();
    }
  },
);

test.each(['same scope', 'owner replaced', 'protection revoked'] as const)(
  'a writer invalidating a settled card while the app is away: %s',
  async outcome => {
    const lane = await setup();
    try {
      const view = await render(
        <OverviewWorkoutHeartRateCard active width={302} />,
      );
      await waitFor(() => expect(result()).toHaveTextContent('120 BPM'));
      await act(async () => {
        lane.transition('inactive');
      });
      await act(async () => {
        const writer = await lane.holdStartupWriter();
        await writer.release();
        if (outcome === 'owner replaced') lane.replaceOwner();
        if (outcome === 'protection revoked') lane.revoke();
        if (outcome === 'same scope') notifyWorkoutImportCommitted();
        lane.transition('active');
      });
      if (outcome === 'same scope') {
        await waitFor(() => expect(result()).toHaveTextContent('120 BPM'));
        expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(2);
        const [original, next] = lane.queryWorkoutPeriodHeartRate.mock.calls;
        expect(next?.[0].workouts).toEqual(original?.[0].workouts);
      } else if (outcome === 'protection revoked') {
        // The lock itself hides nothing; only the real write rereads.
        expect(result()).toHaveTextContent('120 BPM');
        await waitFor(() => expect(result()).toHaveTextContent('120 BPM'));
        expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(2);
      } else {
        await waitFor(() =>
          expect(result()).toHaveTextContent(/심박수를 확인할 수 없어요/),
        );
        expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
      }
      expect(lane.requestReadAuthorizations).not.toHaveBeenCalled();
      await view.unmount();
    } finally {
      lane.close();
    }
  },
);

test.each(['available', 'revoked', 'rejected'] as const)(
  'a workout import superseding an in-flight native read: %s',
  async outcome => {
    const lane = await setup();
    const old = lane.holdNativeQuery();
    try {
      const view = await render(
        <OverviewWorkoutHeartRateCard active width={302} />,
      );
      await old.entered;
      const replacement = lane.holdNativeQuery();
      await act(async () => {
        lane.transition('inactive');
        notifyWorkoutImportCommitted();
        old.release(true);
      });
      expect(result()).toHaveTextContent(/불러오는 중/);
      await act(async () => {
        lane.transition('active');
      });
      await replacement.entered;
      expect(result()).toHaveTextContent(/불러오는 중/);
      await act(async () => {
        // A lock notification does not deny the read; only a real native
        // failure does.
        if (outcome === 'revoked') lane.revoke();
        replacement.release(outcome !== 'rejected');
      });
      if (outcome === 'rejected') {
        await waitFor(() =>
          expect(result()).toHaveTextContent(/심박수를 확인할 수 없어요/),
        );
      } else {
        await waitFor(() => expect(result()).toHaveTextContent('120 BPM'));
      }
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(2);
      expect(lane.requestReadAuthorizations).not.toHaveBeenCalled();
      await view.unmount();
    } finally {
      old.release(true);
      lane.close();
    }
  },
);
