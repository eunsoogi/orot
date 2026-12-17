import '../testSupport/mockChartKit';
import '../../../test-support/mocks/unfocusedNavigator';
import { render, screen, within } from '@testing-library/react-native';
import { ChartPlot } from '../../ui/charts';
import { OverviewMetrics } from './OverviewMetrics';
import type { OverviewMetricProjection } from './metricProjection';
import { useOverviewMetrics } from './useOverviewMetrics';

jest.mock('./useOverviewMetrics');
jest.mock('../../ui/charts', () => ({
  ChartPlot: jest.fn(jest.requireActual('../../ui/charts').ChartPlot),
}));
const mocked = jest.mocked(useOverviewMetrics);
const chartPlot = jest.mocked(ChartPlot);

test.each([
  ['loading', undefined],
  ['failed', '기록을 불러오지 못했어요.'],
] as const)(
  'reports the initial %s state in one line without a chart frame',
  async (state, message) => {
    const retry = jest.fn();
    mocked.mockReturnValue({
      selection: ['sleep', 'heartRate'],
      metrics: {},
      quantityTruncated: false,
      workoutRead: { status: 'reading' as const },
      state,
      retry,
      save: jest.fn(),
    });
    chartPlot.mockClear();
    await render(<OverviewMetrics />);
    expect(screen.getByTestId('overview-metric-grid')).toBeTruthy();
    expect(chartPlot).not.toHaveBeenCalled();
    if (message)
      expect(
        screen.getByTestId('overview-metric-status-sleep-message'),
      ).toHaveTextContent(message);
    // Loading reserves the shared line; the heart panel keeps its own rows.
    const hidden = { includeHiddenElements: true };
    for (const [id, whileLoading] of [
      ['overview-metric-status-sleep-message-reserved', true],
      ['overview-widget-skeleton-sleep', false],
      ['overview-widget-skeleton-heartRate', true],
    ] as const)
      expect(Boolean(screen.queryByTestId(id, hidden))).toBe(
        state === 'loading' && whileLoading,
      );

    if (state === 'failed') {
      // One alert on the whole screen, and it is the section's.
      const section = screen.getByTestId('overview-health-overview-section');
      const alert = within(section).getByRole('alert');
      expect(screen.getByRole('alert')).toBe(alert);
      expect(alert).toHaveTextContent('건강 기록을 불러오지 못했어요.');
      expect(screen.queryByRole('button', { name: '다시 시도' })).toBeNull();
      expect(retry).not.toHaveBeenCalled();
    }
  },
);

test.each([
  ['refreshing', 'ready'],
  ['stale', 'stale'],
] as const)(
  'retains metric values and the chart marks them %s',
  async (state, chartState) => {
    const metric: OverviewMetricProjection = {
      metric: 'steps',
      unit: 'count',
      source: 'Synthetic Watch App',
      measuredAt: '2026-10-14T10:00:00Z',
      timeZone: 'Asia/Seoul',
      latest: { date: '2026-10-14', value: 500 },
      days: [
        { date: '2026-10-13', value: 450, partial: false },
        { date: '2026-10-14', value: 500, partial: false },
      ],
      comparison: null,
    };
    const retry = jest.fn();
    mocked.mockReturnValue({
      selection: ['steps', 'sleep'],
      metrics: { steps: metric },
      quantityTruncated: false,
      workoutRead: { status: 'reading' as const },
      state,
      retry,
      save: jest.fn(),
    });
    chartPlot.mockClear();
    const view = await render(<OverviewMetrics />);
    expect(screen.getByText('500걸음')).toBeTruthy();
    expect(
      screen.queryByTestId('overview-widget-skeleton-steps', {
        includeHiddenElements: true,
      }),
    ).toBeNull();
    const chartProps = chartPlot.mock.calls.find(
      ([props]) => props.data.metric === 'steps',
    )?.[0];
    expect(chartProps?.data.coverage.status).toBe(chartState);
    expect(
      chartProps?.data.series[0]?.points.map(point => point.value),
    ).toEqual([450, 500]);
    const chart = within(screen.getByTestId('overview-metric-chart-steps'));
    if (state === 'stale') {
      expect(chart.getByText(/이전에 불러온/u)).toBeTruthy();
    } else {
      expect(chart.queryByText(/불러오는 중/u)).toBeNull();
      expect(screen.getByTestId('overview-metric-chart-steps')).toHaveProp(
        'accessibilityState',
        { busy: false },
      );
      expect(
        chart.getByTestId('overview-metric-chart-steps-plot').props
          .accessibilityLabel,
      ).toContain('2026-10-14');
      expect(
        screen.getByText('최근 14일과 오늘에 기록이 없어요.'),
      ).toBeTruthy();
      expect(
        chartPlot.mock.calls.some(([props]) => props.data.metric === 'sleep'),
      ).toBe(false);

      const next = {
        ...metric,
        latest: { ...metric.latest, value: 620 },
        days: [metric.days[0]!, { ...metric.days[1]!, value: 620 }],
      };
      mocked.mockReturnValue({
        selection: ['steps', 'sleep'],
        metrics: { steps: next },
        quantityTruncated: false,
        workoutRead: { status: 'reading' as const },
        state: 'ready',
        retry,
        save: jest.fn(),
      });
      chartPlot.mockClear();
      await view.rerender(<OverviewMetrics />);
      expect(screen.getByText('620걸음')).toBeTruthy();
      expect(screen.queryByText('500걸음')).toBeNull();
      expect(
        chartPlot.mock.calls
          .find(([props]) => props.data.metric === 'steps')?.[0]
          .data.series[0]?.points.map(point => point.value),
      ).toEqual([450, 620]);
      // An actual clear takes the original loading branch and no stale label.
      mocked.mockReturnValue({
        selection: ['steps', 'sleep'],
        metrics: {},
        quantityTruncated: false,
        workoutRead: { status: 'reading' as const },
        state: 'loading',
        retry,
        save: jest.fn(),
      });
      await view.rerender(<OverviewMetrics />);
      expect(screen.queryByText('620걸음')).toBeNull();
      expect(
        screen.getByTestId('overview-metric-status-steps-message-reserved', {
          includeHiddenElements: true,
        }),
      ).toBeTruthy();
    }
    if (state === 'stale') {
      expect(screen.getByRole('alert')).toHaveTextContent(
        '기록을 새로 불러오지 못해 이전 데이터를 표시하고 있어요.',
      );
      expect(screen.queryByRole('button', { name: '다시 시도' })).toBeNull();
      expect(retry).not.toHaveBeenCalled();
    }
  },
);

test.each(['sleep', 'bodyMass', 'steps', 'workouts', 'bloodPressure'] as const)(
  'an empty %s card shows one specific line and no chart frame',
  async metric => {
    mocked.mockReturnValue({
      selection: [metric],
      metrics: {},
      quantityTruncated: false,
      workoutRead: { status: 'reading' as const },
      state: 'ready',
      retry: jest.fn(),
      save: jest.fn(),
    });
    chartPlot.mockClear();
    await render(<OverviewMetrics />);
    const card = screen.getByTestId(`overview-metric-${metric}`);
    expect(
      within(card).getAllByText('최근 14일과 오늘에 기록이 없어요.'),
    ).toHaveLength(1);
    expect(screen.queryByText('표시할 기록이 없어요.')).toBeNull();
    // Keep the raw text: the default normalizer turns U+00A0 into a space.
    expect(card).not.toHaveTextContent(/\u00a0/u, {
      normalizer: text => text,
    });
    expect(chartPlot).not.toHaveBeenCalled();
    expect(
      within(card).queryByTestId(`overview-metric-chart-container-${metric}`),
    ).toBeNull();
  },
);

test('ordinary refresh preserves both populated and settled empty heart rows', async () => {
  const heartRate: OverviewMetricProjection = {
    metric: 'heartRate',
    unit: 'count/min',
    source: 'Synthetic Watch App',
    measuredAt: '2026-10-14T10:00:00Z',
    timeZone: 'Asia/Seoul',
    latest: { date: '2026-10-14', value: 66 },
    days: [{ date: '2026-10-14', value: 66, partial: false }],
    comparison: null,
  };
  const snapshot = {
    selection: ['heartRate'] as const,
    metrics: { heartRate },
    quantityTruncated: false,
    workoutRead: { status: 'reading' as const },
    retry: jest.fn(),
    save: jest.fn(),
  };
  mocked.mockReturnValue({ ...snapshot, state: 'ready' });
  const view = await render(<OverviewMetrics />);
  const tile = () => screen.getByTestId('overview-metric-tile-heartRate');
  const mountedTile = tile();
  expect(within(mountedTile).getByText('66 BPM')).toBeVisible();
  const resting = () =>
    within(tile()).getByTestId('overview-metric-restingHeartRate');
  expect(within(resting()).getByText('– BPM')).toBeVisible();
  mocked.mockReturnValue({ ...snapshot, state: 'refreshing' });
  await view.rerender(<OverviewMetrics />);
  expect(screen.queryByTestId('overview-metric-load-error')).toBeNull();
  expect(tile()).toBe(mountedTile);
  expect(within(resting()).getByText('– BPM')).toBeVisible();
  expect(within(tile()).getByText('66 BPM')).toBeVisible();
  mocked.mockReturnValue({ ...snapshot, metrics: {}, state: 'failed' });
  await view.rerender(<OverviewMetrics />);
  expect(screen.getByTestId('overview-metric-load-error')).toBeVisible();
  expect(screen.queryByText('66 BPM')).toBeNull();
  // The failed panel folds into one quiet line beside the section alert.
  expect(within(tile()).getByText('기록을 불러오지 못했어요.')).toBeVisible();
  expect(within(tile()).queryByTestId('overview-heart-subrows')).toBeNull();
});
