import '../../../test-support/mocks/focusedNavigator';
import { expectUnifiedHeartLoading } from './testSupport/overviewHeartForegroundFixture';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { OverviewMetrics } from './OverviewMetrics';
import { useOverviewMetrics } from './useOverviewMetrics';
import { useOverviewWorkoutPeriodHeartRate } from './useOverviewWorkoutPeriodHeartRate';
import { createMetric } from './testSupport/overviewMetricLayoutFixtures';
import type { OverviewMetricChoice } from './metricSelection';

jest.mock('./useOverviewMetrics');
jest.mock('./useOverviewWorkoutPeriodHeartRate');

const selected = ['sleep', 'heartRate', 'steps'] as const;
const state = () => ({
  selection: selected as readonly OverviewMetricChoice[],
  metrics: {
    sleep: createMetric('sleep'),
    steps: createMetric('steps'),
    heartRate: {
      ...createMetric('heartRate'),
      days: [
        {
          date: '2026-10-14',
          partial: false,
          value: 70,
          range: { minimum: 60.99, maximum: 90.99, samples: 3 },
        },
      ],
    },
    restingHeartRate: {
      ...createMetric('restingHeartRate'),
      latest: { date: '2026-10-14', value: 61.99 },
    },
    walkingHeartRate: {
      ...createMetric('walkingHeartRate'),
      latest: { date: '2026-10-14', value: 102.99 },
    },
  },
  quantityTruncated: false,
  workoutRead: { status: 'reading' as const },
  state: 'ready' as const,
  retry: jest.fn(),
  save: jest.fn(),
});
const mocked = jest.mocked(useOverviewMetrics);
const workout = jest.mocked(useOverviewWorkoutPeriodHeartRate);
const shell = () => screen.getByTestId('overview-metric-grid');
const resize = (width: number) =>
  fireEvent(shell(), 'layout', { nativeEvent: { layout: { width } } });

test('renders one chartless card with independently labeled real values at narrow and wide widths', async () => {
  const reading = {
    status: 'available' as const,
    minimum: 70.99,
    mean: 118.99,
    maximum: 141.99,
    sampleCount: 3,
    firstSampleAtMs: 111,
    lastSampleAtMs: 222,
    fromInclusive: '2035-01-01T00:00:00.000Z',
    toExclusive: '2035-01-08T00:00:00.000Z',
    membershipRevision: 'v1:' + '0'.repeat(64),
  };
  const data = state();
  mocked.mockReturnValue({
    ...data,
    heart: { workout: reading, retire: jest.fn() },
    workoutRead: { status: 'ready', value: reading },
  });
  await render(<OverviewMetrics />);
  for (const width of [338, 760]) {
    await resize(width);
    const panel = within(screen.getByTestId('overview-heart-panel'));
    expect(panel.getByRole('header', { name: '심박수' })).toBeVisible();
    expect(panel.queryByText('평균 심박수')).toBeNull();
    expect(panel.queryByText('범위 60–90 BPM')).toBeNull();
    expect(panel.getByLabelText(/평균 심박수.*범위 60–90 BPM/u)).toBeVisible();
    expect(panel.getByText('안정 시 심박수')).toBeVisible();
    expect(panel.getByText('걷기 평균 심박수')).toBeVisible();
    expect(panel.getByText('운동 심박수')).toBeVisible();
    expect(panel.getByText('61 BPM')).toBeVisible();
    expect(panel.getByText('102 BPM')).toBeVisible();
    expect(panel.getByText('118 BPM')).toBeVisible();
    expect(panel.queryAllByTestId(/^overview-metric-chart-/u)).toHaveLength(0);
  }
});

test('does not mount a heart card or workout read when heart is unselected', async () => {
  workout.mockClear();
  mocked.mockReturnValue({ ...state(), selection: ['sleep', 'steps'] });
  await render(<OverviewMetrics />);
  expect(screen.getByTestId('overview-metric-sleep')).toBeVisible();
  expect(screen.queryByTestId('overview-heart-panel')).toBeNull();
  expect(workout).not.toHaveBeenCalled();
});

test('embedded rows share one parent loading state without independent admission', async () => {
  workout.mockClear();
  mocked.mockReturnValue({ ...state(), metrics: {}, state: 'loading' });
  const { rerender } = await render(<OverviewMetrics />);
  await expectUnifiedHeartLoading();
  expect(workout).not.toHaveBeenCalled();
  mocked.mockReturnValue({ ...state(), state: 'failed' });
  await rerender(<OverviewMetrics />);
  expect(workout).not.toHaveBeenCalled();
  expect(
    screen.queryByTestId('overview-widget-skeleton-workoutHeartRate'),
  ).toBeNull();
});
