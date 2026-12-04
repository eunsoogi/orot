import { useIsFocused } from '@react-navigation/native';
import { AppState, type AppStateStatus } from 'react-native';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import { notifyWorkoutImportCommitted } from '../../healthkit/workoutImportEvents';
import { readIsolatedOverview } from '../../storage/secureDatabase';
import { OverviewMetrics } from './OverviewMetrics';
import { saveOverviewMetricSelection } from './metricSelection';
import { setup } from './testSupport/overviewWorkoutCardHarness';
import { expectUnifiedHeartLoading } from './testSupport/overviewHeartForegroundFixture';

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
  'retains correct shared panel ownership over interrupted and changed selection: %s',
  async outcome => {
    const lane = await setup();
    const previousPhase = AppState.currentState;
    AppState.currentState = 'active';
    jest.mocked(useIsFocused).mockReturnValue(true);
    const probe = lane.holdSecondProbe();
    let selectionRemoved = false;
    let appEvent: ((phase: AppStateStatus) => void) | undefined;
    const listener = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((event, change) => {
        if (event === 'change') appEvent = change;
        return { remove: jest.fn() };
      });
    let finishRefresh: (() => void) | undefined;
    jest
      .mocked(readIsolatedOverview)
      .mockImplementation(async (_now, _signal, publish) => {
        const emit = () =>
          publish({
            selection: selectionRemoved ? [] : ['heartRate'],
            chart: { metrics: {}, quantityTruncated: false },
          });
        if (
          !finishRefresh &&
          jest.mocked(readIsolatedOverview).mock.calls.length === 1
        ) {
          emit();
        } else {
          await new Promise<void>(done => {
            finishRefresh = () => {
              emit();
              done();
            };
          });
        }
        return 'published';
      });
    try {
      const view = await render(<OverviewMetrics />);
      await probe.entered;
      expect(lane.queryWorkoutPeriodHeartRate).not.toHaveBeenCalled();
      if (outcome === 'settings') {
        jest.mocked(useIsFocused).mockReturnValue(false);
        await view.rerender(<OverviewMetrics />);
        selectionRemoved = true;
        await saveOverviewMetricSelection(lane.repository, ['sleep', 'steps']);
        jest.mocked(useIsFocused).mockReturnValue(true);
        await view.rerender(<OverviewMetrics />);
      } else {
        await act(async () => {
          lane.transition(
            outcome === 'background' || outcome === 'removed'
              ? 'background'
              : 'inactive',
          );
          if (outcome === 'revoked') lane.revoke();
          if (outcome === 'removed') {
            selectionRemoved = true;
            await saveOverviewMetricSelection(lane.repository, [
              'sleep',
              'steps',
            ]);
          }
          // Native foreground can precede the RN notification and reap stale authority.
          lane.transition('active');
        });
        expect(lane.queryWorkoutPeriodHeartRate).not.toHaveBeenCalled();
        await act(async () => appEvent?.('active'));
      }
      if (outcome === 'revoked') {
        await act(async () => notifyWorkoutImportCommitted());
        expect(readIsolatedOverview).toHaveBeenCalledTimes(2);
        await act(async () => {
          probe.release(false);
          finishRefresh?.();
        });
        expect(screen.queryByText('120 BPM')).toBeNull();
      } else {
        await waitFor(() => expect(finishRefresh).toBeDefined());
        expect(readIsolatedOverview).toHaveBeenCalledTimes(2);
        await act(async () => probe.release(true));
        if (outcome === 'available' || outcome === 'background') {
          await waitFor(() =>
            expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1),
          );
          expect(await screen.findByText('120 BPM')).toBeVisible();
        }
        await act(async () => finishRefresh?.());
        if (outcome === 'available' || outcome === 'background')
          expect(await screen.findByText('120 BPM')).toBeVisible();
        else expect(screen.queryByTestId('overview-heart-panel')).toBeNull();
      }
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(
        outcome === 'available' || outcome === 'background' ? 1 : 0,
      );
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
  'dispatches protected workout early but publishes with the held cold projection: %s',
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
        expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(
          outcome === 'available' ? 1 : 0,
        ),
      );
      if (outcome === 'available')
        expect(await screen.findByText('120 BPM')).toBeVisible();
      else expect(screen.queryByText('120 BPM')).toBeNull();
      await act(async () => release?.());
      await waitFor(() =>
        expect(result()).toHaveTextContent(
          outcome === 'available'
            ? '120 BPM'
            : '건강 기록을 불러오지 못했어요.',
        ),
      );
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(
        outcome === 'available' ? 1 : 0,
      );
      expect(lane.requestReadAuthorizations).not.toHaveBeenCalled();
      await view.unmount();
      expect(remove).toHaveBeenCalledTimes(1);
    } finally {
      listener.mockRestore();
      lane.close();
    }
  },
);
