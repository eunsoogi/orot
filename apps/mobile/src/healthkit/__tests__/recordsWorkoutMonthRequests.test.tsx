import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/ownedMemoryDatabase';
import { AppState } from 'react-native';
import { fireEvent, renderHook, screen } from '@testing-library/react-native';
import requests from '../../../../../scripts/tests/fixtures/records-month-requests.json';
import { deviceTimeZone } from '../../i18n/civilTime';
import { setup } from '../../routes/overview/testSupport/overviewWorkoutCardHarness';
import { recordsWorkoutPeriodForWindow } from '../recordsWorkoutMonthScope';
import {
  availableWorkoutMonthChart,
  openWorkoutFilter,
  retry,
} from '../testSupport/workoutMonthChartPanelFixture';
import { useHealthRecordCategoryPages } from '../useHealthRecordCategoryPages';

jest.mock('../../i18n/civilTime', () => ({
  ...jest.requireActual('../../i18n/civilTime'),
  deviceTimeZone: jest.fn(),
}));
const zone = jest.mocked(deviceTimeZone);

afterEach(() => jest.useRealTimers());

// The Swift host test decodes the same rows with the shipping native check.
test.each(requests)(
  'Records requests the month that native accepts: $name',
  async ({ now, request }) => {
    jest.useFakeTimers({ now: Date.parse(now) });
    zone.mockReturnValue(request.recordsMonthChart.timeZone);
    const load = jest.fn(async () => ({ records: [], nextCursor: null }));
    const view = await renderHook(() => useHealthRecordCategoryPages(load));
    const { monthWindow, monthTimeZone } = view.result.current;
    expect({
      ...recordsWorkoutPeriodForWindow(
        monthWindow.fromInclusive,
        monthWindow.toInclusive,
      ),
      recordsMonthChart: { timeZone: monthTimeZone },
    }).toEqual(request);
    await view.unmount();
  },
);

test('Retry and a new selection after travel keep the timezone that opened the month', async () => {
  const prior = AppState.currentState;
  AppState.currentState = 'active';
  zone.mockReturnValue('Asia/Seoul');
  const lane = await setup();
  const query = lane.queryWorkoutPeriodHeartRate;
  query.mockImplementation(availableWorkoutMonthChart);
  query.mockImplementationOnce(async request => ({
    ...(await availableWorkoutMonthChart(request)),
    status: 'unavailable',
    reason: 'busy',
  }));
  const chart = 'health-records-workout-heart-rate-chart';
  try {
    const view = await openWorkoutFilter();
    const action = await screen.findByTestId(retry);
    zone.mockReturnValue('America/New_York');
    await fireEvent.press(action);
    expect(await screen.findByTestId(chart)).toBeVisible();
    await fireEvent.press(screen.getByTestId('health-record-filter-steps'));
    await fireEvent.press(screen.getByTestId('health-record-filter-workouts'));
    expect(await screen.findByTestId(chart)).toBeVisible();
    const [first, ...later] = query.mock.calls.map(([request]) => ({
      ...request,
      callId: undefined,
    }));
    expect(first).toMatchObject({
      recordsMonthChart: { timeZone: 'Asia/Seoul' },
    });
    expect(later).toEqual([first, first]);
    await view.unmount();
  } finally {
    await lane.close();
    AppState.currentState = prior;
  }
});
