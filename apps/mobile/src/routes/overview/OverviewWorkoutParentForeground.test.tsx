import { useIsFocused } from '@react-navigation/native';
import { AppState, type AppStateStatus } from 'react-native';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import { notifyWorkoutImportCommitted } from '../../healthkit/workoutImportEvents';
import { readIsolatedOverview } from '../../storage/secureDatabase';
import { OverviewMetrics } from './OverviewMetrics';
import { saveOverviewMetricSelection } from './metricSelection';
import { setup } from './testSupport/overviewWorkoutCardHarness';

jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: jest.fn(() => true),
}));
jest.mock('../../storage/secureDatabase', () => ({
  readIsolatedOverview: jest.fn(),
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));

const result = () => screen.getByTestId('overview-workout-heart-rate-result');

test.each([
  'available',
  'revoked',
  'background',
  'removed',
  'settings',
] as const)(
  'keeps the first workout panel through app return and lock; only a selection change removes it: %s',
  async outcome => {
    const lane = await setup();
    const previousPhase = AppState.currentState;
    AppState.currentState = 'active';
    jest.mocked(useIsFocused).mockReturnValue(true);
    let selectionRemoved = false;
    const appEvents = new Set<(phase: AppStateStatus) => void>();
    const listener = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((event, change) => {
        if (event === 'change') appEvents.add(change);
        return { remove: () => appEvents.delete(change) };
      });
    jest
      .mocked(readIsolatedOverview)
      .mockImplementation(async (_now, _signal, publish) => {
        publish({
          selection: selectionRemoved ? [] : ['heartRate'],
          chart: { metrics: {}, quantityTruncated: false },
        });
        return 'published';
      });
    try {
      const view = await render(<OverviewMetrics />);
      expect(await screen.findByText('120 BPM')).toBeVisible();
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
      const charts = jest.mocked(readIsolatedOverview).mock.calls.length;
      if (outcome === 'settings') {
        jest.mocked(useIsFocused).mockReturnValue(false);
        await view.rerender(<OverviewMetrics />);
        selectionRemoved = true;
        await saveOverviewMetricSelection(lane.repository, ['sleep', 'steps']);
        jest.mocked(useIsFocused).mockReturnValue(true);
        await view.rerender(<OverviewMetrics />);
      } else {
        await act(async () => {
          const away =
            outcome === 'background' || outcome === 'removed'
              ? ('background' as const)
              : ('inactive' as const);
          AppState.currentState = away;
          lane.transition(away);
          for (const change of [...appEvents]) change(away);
          if (outcome === 'revoked') {
            lane.revoke();
            lane.restoreProtection();
          }
          if (outcome === 'removed') {
            selectionRemoved = true;
            await saveOverviewMetricSelection(lane.repository, [
              'sleep',
              'steps',
            ]);
          }
          AppState.currentState = 'active';
          lane.transition('active');
          for (const change of [...appEvents]) change('active');
        });
      }
      if (outcome === 'removed' || outcome === 'settings') {
        // The saved selection change is a real data change.
        await waitFor(() =>
          expect(screen.queryByTestId('overview-heart-panel')).toBeNull(),
        );
      } else {
        // An ordinary return or lock notification keeps the same panel
        // and starts no chart or workout read.
        expect(screen.getByText('120 BPM')).toBeVisible();
        expect(readIsolatedOverview).toHaveBeenCalledTimes(charts);
      }
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
      expect(lane.requestReadAuthorizations).not.toHaveBeenCalled();
      await view.unmount();
    } finally {
      AppState.currentState = previousPhase;
      listener.mockRestore();
      lane.close();
    }
  },
);

test.each(['available', 'denied'] as const)(
  'dispatches workout early and publishes with the held cold projection regardless of a native lock: %s',
  async outcome => {
    const lane = await setup();
    jest.mocked(useIsFocused).mockReturnValue(true);
    const remove = jest.fn();
    const listener = jest
      .spyOn(AppState, 'addEventListener')
      .mockReturnValue({ remove });
    let release: (() => void) | undefined;
    jest
      .mocked(readIsolatedOverview)
      .mockImplementation(async (_now, _signal, publish) => {
        await new Promise<void>(resolve => {
          release = resolve;
        });
        publish({
          selection: ['heartRate'],
          chart: { metrics: {}, quantityTruncated: false },
        });
        return 'published';
      });
    try {
      if (outcome === 'denied') lane.revoke();
      const view = await render(<OverviewMetrics />);
      await waitFor(() => expect(release).toBeDefined());
      await waitFor(() =>
        expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1),
      );
      expect(await screen.findByText('120 BPM')).toBeVisible();
      await act(async () => release?.());
      await waitFor(() => expect(result()).toHaveTextContent('120 BPM'));
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
      expect(lane.requestReadAuthorizations).not.toHaveBeenCalled();
      await view.unmount();
      expect(remove).toHaveBeenCalledTimes(1);
    } finally {
      listener.mockRestore();
      lane.close();
    }
  },
);
