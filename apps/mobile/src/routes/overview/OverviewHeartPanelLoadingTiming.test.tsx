import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { t } from '../../i18n';
import { OverviewHeartPanel } from './OverviewHeartPanel';
import { createMetric } from './overviewMetricLayoutFixtures';
import type { WorkoutPeriodResult } from '../../healthkit/workoutPeriodNativeRead';
import { useStartupOverviewGroupReceipt } from '../../appEntry/StartupOverviewViewReceipts';

jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: () => false,
}));
jest.mock('../../appEntry/StartupOverviewViewReceipts', () => {
  const actual = jest.requireActual(
    '../../appEntry/StartupOverviewViewReceipts',
  );
  return {
    ...actual,
    useStartupOverviewGroupReceipt: jest.fn(
      actual.useStartupOverviewGroupReceipt,
    ),
  };
});

const loadingLabel = t('healthRecords.loading');
const heartRate = createMetric('heartRate');
const workout: WorkoutPeriodResult = {
  status: 'available',
  minimum: 70,
  mean: 120,
  maximum: 141,
  sampleCount: 3,
  firstSampleAtMs: 111,
  lastSampleAtMs: 222,
  fromInclusive: '2035-01-01T00:00:00.000Z',
  toExclusive: '2035-01-08T00:00:00.000Z',
  membershipRevision: 'v1:' + '0'.repeat(64),
};
const panel = () => within(screen.getByTestId('overview-heart-panel'));
const workoutRow = () =>
  screen.getByTestId('overview-workout-heart-rate-result');
const reload = 'overview-metric-workoutHeartRate-retry';

// Literal milliseconds (delay 300, minimum 500, time-out 10 000) pin the
// shared timing instead of restating the shared constant.
beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

test('pending rows follow the shared delay and are never announced', async () => {
  await render(<OverviewHeartPanel width={304} state="loading" metrics={{}} />);
  // Before the delay the rows keep their height but nothing is shown or read.
  expect(panel().queryAllByLabelText(loadingLabel)).toHaveLength(0);
  expect(
    panel().getByTestId('overview-widget-skeleton-heartRate', {
      includeHiddenElements: true,
    }),
  ).toBeTruthy();
  await act(async () => jest.advanceTimersByTime(299));
  expect(panel().queryAllByLabelText(loadingLabel)).toHaveLength(0);
  await act(async () => jest.advanceTimersByTime(1));
  // Four skeletons, one loading sentence: only the first row names it.
  expect(panel().getAllByLabelText(loadingLabel)).toHaveLength(1);
  expect(
    within(screen.getByTestId('overview-metric-heartRate')).getByLabelText(
      loadingLabel,
    ),
  ).toBeTruthy();
  expect(panel().queryAllByRole('alert')).toHaveLength(0);
});

test('a shown pending row stays for the minimum before its value', async () => {
  const view = await render(
    <OverviewHeartPanel width={304} state="loading" metrics={{}} />,
  );
  await act(async () => jest.advanceTimersByTime(300));
  await act(async () =>
    view.rerender(
      <OverviewHeartPanel
        width={304}
        state="ready"
        metrics={{ heartRate }}
        workout={workout}
      />,
    ),
  );
  expect(screen.queryByText('120 BPM')).toBeNull();
  await act(async () => jest.advanceTimersByTime(499));
  expect(screen.queryByText('120 BPM')).toBeNull();
  await act(async () => jest.advanceTimersByTime(1));
  expect(workoutRow()).toHaveTextContent('120 BPM');
  expect(panel().queryAllByLabelText(loadingLabel)).toHaveLength(0);
});

test('a workout read open past the time-out fails once with a working re-read', async () => {
  const retry = jest.fn();
  const view = await render(
    <OverviewHeartPanel
      width={304}
      state="ready"
      metrics={{ heartRate }}
      onRetry={retry}
    />,
  );
  await act(async () => jest.advanceTimersByTime(9_999));
  expect(panel().queryAllByRole('alert')).toHaveLength(0);
  expect(screen.queryByTestId(reload)).toBeNull();

  await act(async () => jest.advanceTimersByTime(1));
  expect(panel().getAllByRole('alert')).toHaveLength(1);
  expect(workoutRow()).toHaveTextContent(
    '운동 심박수 기록을 불러오지 못했어요.',
  );

  await fireEvent.press(screen.getByTestId(reload));
  expect(retry).toHaveBeenCalledTimes(1);
  // The explicit re-read restarts the shared timing.
  expect(panel().queryAllByRole('alert')).toHaveLength(0);
  expect(screen.queryByTestId(reload)).toBeNull();

  await act(async () =>
    view.rerender(
      <OverviewHeartPanel
        width={304}
        state="ready"
        metrics={{ heartRate }}
        workout={workout}
        onRetry={retry}
      />,
    ),
  );
  expect(workoutRow()).toHaveTextContent('120 BPM');
  await act(async () => jest.advanceTimersByTime(10_000));
  expect(panel().queryAllByRole('alert')).toHaveLength(0);
  expect(screen.queryByTestId(reload)).toBeNull();
});

test('rows waiting on the section read fail quietly; the section owns that alert', async () => {
  await render(
    <OverviewHeartPanel
      width={304}
      state="loading"
      metrics={{}}
      onRetry={jest.fn()}
    />,
  );
  await act(async () => jest.advanceTimersByTime(10_000));
  // Every row failed together: the panel folds to one quiet line.
  expect(panel().getAllByText(t('chart.state.error'))).toHaveLength(1);
  expect(panel().queryAllByText(t('overview.metricError'))).toHaveLength(0);
  expect(screen.queryByTestId('overview-heart-subrows')).toBeNull();
  expect(panel().queryAllByRole('alert')).toHaveLength(0);
  expect(screen.queryByTestId(reload)).toBeNull();
});

test('the workout row alert names its row, not the whole section', async () => {
  await render(
    <OverviewHeartPanel
      width={304}
      state="ready"
      metrics={{ heartRate }}
      onRetry={jest.fn()}
    />,
  );
  await act(async () => jest.advanceTimersByTime(10_000));
  const [alert] = panel().getAllByRole('alert');
  expect(alert).toHaveTextContent('운동 심박수 기록을 불러오지 못했어요.');
  expect(alert).not.toHaveTextContent(t('overview.metricError'));
});

test('a display-only section time-out leaves the workout receipt to the read', async () => {
  const receipt = jest.mocked(useStartupOverviewGroupReceipt);
  receipt.mockClear();
  await render(
    <OverviewHeartPanel
      width={304}
      state="failed"
      receiptState="loading"
      metrics={{}}
    />,
  );
  expect(panel().getAllByText(t('chart.state.error'))).toHaveLength(1);
  expect(receipt).toHaveBeenLastCalledWith('workoutHeart', undefined);
});
