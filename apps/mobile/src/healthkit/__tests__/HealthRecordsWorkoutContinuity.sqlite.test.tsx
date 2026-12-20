import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/ownedMemoryDatabase';
import { AppState } from 'react-native';
import { act, screen, waitFor } from '@testing-library/react-native';
import {
  resultFor,
  setup,
} from '../../routes/overview/testSupport/overviewWorkoutCardHarness';
import { notifyLocalDataCleared } from '../../storage/localDataClearEvents';
import { commitFixtureRecordsWorkoutWake } from '../testSupport/recordsObservedCommitFixture';
import {
  chart,
  openWorkoutFilter,
  retry,
} from '../testSupport/workoutMonthChartPanelFixture';

test.each(['pending', 'typed-failure'] as const)(
  'leaves verified workout value resident through lock after %s refresh',
  async mode => {
    const prior = AppState.currentState;
    AppState.currentState = 'active';
    const lane = await setup();
    let finish: (() => void) | undefined;
    const query = lane.queryWorkoutPeriodHeartRate;
    query.mockImplementationOnce(async request => resultFor(request));
    if (mode === 'pending')
      query.mockImplementationOnce(
        request =>
          new Promise(resolve => {
            finish = () => resolve({ ...resultFor(request), mean: 123 });
          }),
      );
    else
      query.mockResolvedValueOnce({ status: 'unavailable', reason: 'timeout' });
    try {
      const view = await openWorkoutFilter();
      expect(await screen.findByLabelText(/120 BPM/)).toBeVisible();
      await act(() =>
        commitFixtureRecordsWorkoutWake(lane.repository, 'heartRate'),
      );
      if (mode === 'pending') await waitFor(() => expect(finish).toBeDefined());
      else expect(await chart().findByTestId(retry)).toBeVisible();
      expect(screen.getByLabelText(/120 BPM/)).toBeVisible();
      await act(() => lane.revoke());
      expect(chart().queryByTestId(retry)).toBeNull();
      expect(screen.getByLabelText(/120 BPM/)).toBeVisible();
      await act(() => lane.restoreProtection());
      await act(async () => finish?.());
      expect(screen.getByLabelText(/120 BPM/)).toBeVisible();
      expect(screen.queryByLabelText(/123 BPM/)).toBeNull();
      expect(query).toHaveBeenCalledTimes(2);
      await act(() => notifyLocalDataCleared());
      expect(screen.queryByLabelText(/120 BPM/)).toBeNull();
      await view.unmount();
    } finally {
      finish?.();
      await lane.close();
      AppState.currentState = prior;
    }
  },
);
