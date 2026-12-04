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

test('two app switches preserve the settled workout without starting a replacement', async () => {
  const lane = await setup();
  const originalPhase = AppState.currentState;
  AppState.currentState = 'active';
  const app = captureOverviewAppState();
  const isolated = jest.mocked(readIsolatedOverview);
  isolated.mockImplementation(async (_date, _signal, publish) => {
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
    expect(proof.probes()).toBe(0);
    expect(screen.getByText('122 BPM')).toBeVisible();
    await move('background');
    await move('active');
    expect(proof.probes()).toBe(0);
    expect(await screen.findByText('122 BPM')).toBeVisible();
    expect(isolated).toHaveBeenCalledTimes(1);
    expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
  } finally {
    await view.unmount();
    app.restore();
    AppState.currentState = originalPhase;
    lane.close();
  }
});
