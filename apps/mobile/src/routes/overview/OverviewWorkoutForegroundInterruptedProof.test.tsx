import { act, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { readIsolatedOverview } from '../../storage/secureDatabase';
import OverviewRoute from '../OverviewRoute';
import { captureOverviewAppState } from './testSupport/overviewHeartForegroundFixture';
import { resultFor, setup } from './testSupport/overviewWorkoutCardHarness';

jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: () => true,
}));
jest.mock('../../storage/secureDatabase', () => ({
  readIsolatedOverview: jest.fn(),
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));

test('resumes the settled workout proof after a second app switch interrupts recovery', async () => {
  const lane = await setup();
  const originalPhase = AppState.currentState;
  AppState.currentState = 'active';
  const app = captureOverviewAppState();
  const entered = Promise.withResolvers<AbortSignal>();
  const held = Promise.withResolvers<void>();
  const isolated = jest.mocked(readIsolatedOverview);
  let chartReads = 0;
  isolated.mockImplementation(async (_date, signal, publish) => {
    if (++chartReads === 2) {
      entered.resolve(signal);
      await held.promise;
      return 'discarded';
    }
    publish({
      selection: ['heartRate'],
      chart: { metrics: {}, quantityTruncated: false },
    });
    return 'published';
  });
  lane.queryWorkoutPeriodHeartRate.mockImplementation(async q => ({
    ...resultFor(q),
    mean: 122,
  }));
  const view = await render(
    <OverviewRoute
      appointment={null}
      appointmentState="ready"
      onPrepareVisit={jest.fn()}
      onOpenSchedule={jest.fn()}
      onEditMetricSelection={jest.fn()}
    />,
  );
  const move = (phase: 'active' | 'background') =>
    act(async () => {
      app.move(phase);
      lane.transition(phase);
    });

  try {
    expect(await screen.findByText('122 BPM')).toBeVisible();
    const proof = lane.holdFirstProtectionProbe();
    await move('background');
    await move('active');
    await proof.entered;
    await act(async () => proof.release(false));
    const interrupted = await entered.promise;

    await move('background');
    expect(interrupted.aborted).toBe(true);
    await move('active');
    await act(async () => held.resolve());

    expect(await screen.findByText('122 BPM')).toBeVisible();
    expect(chartReads).toBe(3);
    expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
  } finally {
    held.resolve();
    await view.unmount();
    app.restore();
    AppState.currentState = originalPhase;
    lane.close();
  }
});
