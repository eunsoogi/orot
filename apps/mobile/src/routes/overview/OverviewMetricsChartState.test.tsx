import { render, screen, within } from '@testing-library/react-native';
import { ChartPlot } from '../../ui/charts';
import { OverviewMetrics } from './OverviewMetrics';
import type { OverviewMetricProjection } from './metricProjection';
import { useOverviewMetrics } from './useOverviewMetrics';

jest.mock('./useOverviewMetrics');
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: () => false,
}));
jest.mock('react-native-chart-kit/v2', () => ({
  ChartKitProvider: ({ children }: { children: React.ReactNode }) => children,
  LineChart: () => null,
  BarChart: () => null,
}));
jest.mock('../../ui/charts', () => ({
  ChartPlot: jest.fn(jest.requireActual('../../ui/charts').ChartPlot),
}));
const mocked = jest.mocked(useOverviewMetrics);
const chartPlot = jest.mocked(ChartPlot);

test.each([
  ['loading', 'loading'],
  ['failed', 'error'],
] as const)(
  'reserves shared chart space and reports the initial %s state',
  async (state, chartState) => {
    const retry = jest.fn();
    mocked.mockReturnValue({
      selection: ['sleep', 'heartRate'],
      metrics: {},
      quantityTruncated: false,
      state,
      retry,
      save: jest.fn(),
    });
    chartPlot.mockClear();

    await render(<OverviewMetrics />);

    expect(screen.getByTestId('overview-metric-grid')).toBeTruthy();
    expect(chartPlot).toHaveBeenCalledTimes(1);
    expect(
      chartPlot.mock.calls.map(([props]) => ({
        metric: props.data.metric,
        status: props.data.coverage.status,
        height: props.height,
      })),
    ).toEqual([{ metric: 'sleep', status: chartState, height: 176 }]);

    for (const metric of ['sleep', 'heartRate']) {
      const skeleton = screen.queryByTestId(
        `overview-widget-skeleton-${metric}`,
        { includeHiddenElements: true },
      );
      if (state === 'loading') expect(skeleton).toBeTruthy();
      else expect(skeleton).toBeNull();
    }

    if (state === 'failed') {
      expect(screen.getAllByRole('alert')[0]).toHaveTextContent(
        '건강 기록을 불러오지 못했어요.',
      );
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
        chartPlot.mock.calls.find(
          ([props]) => props.data.metric === 'sleep',
        )?.[0].data.coverage.status,
      ).toBe('empty');

      const next = {
        ...metric,
        latest: { ...metric.latest, value: 620 },
        days: [metric.days[0]!, { ...metric.days[1]!, value: 620 }],
      };
      mocked.mockReturnValue({
        selection: ['steps', 'sleep'],
        metrics: { steps: next },
        quantityTruncated: false,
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
        state: 'loading',
        retry,
        save: jest.fn(),
      });
      await view.rerender(<OverviewMetrics />);
      expect(screen.queryByText('620걸음')).toBeNull();
      expect(
        screen.getByTestId('overview-widget-skeleton-steps', {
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

test('renders the shared empty state while preserving the Home no-history explanation', async () => {
  mocked.mockReturnValue({
    selection: ['sleep', 'heartRate'],
    metrics: {},
    quantityTruncated: false,
    state: 'ready',
    retry: jest.fn(),
    save: jest.fn(),
  });
  chartPlot.mockClear();

  await render(<OverviewMetrics />);

  expect(screen.getAllByText('최근 14일과 오늘에 기록이 없어요.')).toHaveLength(
    1,
  );
  expect(
    chartPlot.mock.calls.map(([props]) => props.data.coverage.status),
  ).toEqual(['empty']);
});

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
  expect(within(resting()).getByText('기록이 없어요.')).toBeVisible();
  mocked.mockReturnValue({ ...snapshot, state: 'refreshing' });
  await view.rerender(<OverviewMetrics />);
  expect(screen.queryByTestId('overview-metric-load-error')).toBeNull();
  expect(tile()).toBe(mountedTile);
  expect(within(resting()).getByText('기록이 없어요.')).toBeVisible();
  expect(within(tile()).getByText('66 BPM')).toBeVisible();
  mocked.mockReturnValue({ ...snapshot, metrics: {}, state: 'failed' });
  await view.rerender(<OverviewMetrics />);
  expect(screen.getByTestId('overview-metric-load-error')).toBeVisible();
  expect(screen.queryByText('66 BPM')).toBeNull();
  expect(
    within(resting()).getByText('건강 기록을 불러오지 못했어요.'),
  ).toBeVisible();
});
