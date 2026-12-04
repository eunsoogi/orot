import { act, render, screen, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { t } from '../../i18n';
import { OverviewWorkoutHeartRateCard } from './OverviewWorkoutHeartRateCard';
import { resultFor, setup } from './testSupport/overviewWorkoutCardHarness';

jest.mock('../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));

test.each([
  'available',
  'visible empty',
  'protected loss',
  'background',
] as const)(
  'parks a native reply if the app briefly resigns before publication: %s',
  async outcome => {
    const lane = await setup();
    const appState = AppState.currentState;
    AppState.currentState = 'active';
    let paused = false;
    // Resign right after the native reply, before the card publishes it.
    const stock = lane.queryWorkoutPeriodHeartRate.getMockImplementation()!;
    lane.queryWorkoutPeriodHeartRate.mockImplementation(async request => {
      const reply = await stock(request);
      if (!paused) {
        paused = true;
        queueMicrotask(() => lane.transition('inactive'));
      }
      return reply;
    });
    if (outcome === 'visible empty')
      lane.queryWorkoutPeriodHeartRate.mockImplementationOnce(async period => {
        paused = true;
        queueMicrotask(() => lane.transition('inactive'));
        return { ...resultFor(period), status: 'emptyVisible' };
      });
    try {
      const ui = await render(
        <OverviewWorkoutHeartRateCard
          active
          selectionEpoch={1}
          width={undefined}
        />,
      );
      try {
        const result = () =>
          screen.getByTestId('overview-workout-heart-rate-result');
        await waitFor(() => expect(paused).toBe(true));
        expect(result()).toHaveTextContent(t('healthRecords.loading'));
        expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
        await act(async () => {
          if (outcome === 'protected loss') lane.revoke();
          if (outcome === 'background') lane.transition('background');
          lane.transition('active');
        });
        await waitFor(() =>
          expect(result()).toHaveTextContent(
            outcome === 'available'
              ? '120 BPM'
              : outcome === 'visible empty'
                ? t('healthRecords.workoutHeartRate.periodEmpty')
                : outcome === 'protected loss'
                  ? // A lock notification does not deny the parked reply.
                    '120 BPM'
                  : t('healthRecords.loading'),
          ),
        );
        expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
        expect(lane.requestReadAuthorizations).not.toHaveBeenCalled();
      } finally {
        await ui.unmount();
      }
    } finally {
      AppState.currentState = appState;
      lane.close();
    }
  },
);
