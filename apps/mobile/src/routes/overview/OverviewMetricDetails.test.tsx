import { render, screen, within } from '@testing-library/react-native';
import { OverviewMetrics } from './OverviewMetrics';
import { useOverviewMetrics } from './useOverviewMetrics';
import type { OverviewMetric } from './metricSelection';
import type { OverviewMetricProjection } from './metricProjection';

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
const mocked = jest.mocked(useOverviewMetrics);

test.each([
  ['sleep', '수면 시간', 'min', 70.4, '1시간 10분', 'min'],
  [
    'heartRate',
    '해당 날짜 측정 평균',
    'count/min',
    70.25,
    '70 BPM',
    'count/min',
  ],
  ['bodyMass', '해당 날짜 마지막 측정', 'kg', 70.25, '70.3 kg', null],
  ['steps', '해당 날짜 기록 합계', 'count', 70.6, '71걸음', 'count'],
] as const)(
  'formats the %s metric in Korean and keeps chart units separate from projection provenance',
  async (
    metric: OverviewMetric,
    statistic: string,
    unit: string,
    measuredValue: number,
    formattedValue: string,
    rawUnit: string | null,
  ) => {
    const projection: OverviewMetricProjection = {
      metric,
      unit,
      source: 'Synthetic Watch App',
      measuredAt: '2026-10-14T10:00:00Z',
      timeZone: 'Asia/Seoul',
      latest: { date: '2026-10-14', value: measuredValue },
      days: [{ date: '2026-10-14', value: measuredValue, partial: false }],
      comparison: null,
    };
    mocked.mockReturnValue({
      selection: [metric, metric === 'sleep' ? 'heartRate' : 'sleep'],
      metrics: { [metric]: projection },
      quantityTruncated: false,
      state: 'ready',
      retry: jest.fn(),
      save: jest.fn(),
    });

    await render(<OverviewMetrics />);

    if (metric === 'heartRate') {
      const measured = within(screen.getByTestId('overview-metric-heartRate'));
      expect(measured.getByText(formattedValue)).toBeVisible();
      expect(measured.getByLabelText(/^평균 심박수/u)).toBeVisible();
      const walking = within(
        screen.getByTestId('overview-metric-walkingHeartRate'),
      );
      expect(walking.getByText('– BPM')).toBeVisible();
      expect(
        walking.getByLabelText(/^걷기 평균 심박수.*기록이 없어요/u),
      ).toBeVisible();
      expect(screen.queryByText('120 BPM')).toBeNull();
      expect(screen.queryByText(/Synthetic Watch App|Asia\/Seoul/u)).toBeNull();
      expect(
        screen.queryByTestId('overview-metric-chart-heartRate'),
      ).toBeNull();
      expect(projection.latest.value).toBe(measuredValue);
      return;
    }
    const summary = screen.getByTestId(`overview-metric-summary-${metric}`);
    expect(summary.props.accessibilityLabel).toContain(statistic);
    expect(summary.props.accessibilityLabel).toContain(`${formattedValue}.`);
    if (rawUnit)
      expect(summary.props.accessibilityLabel).not.toContain(rawUnit);
    expect(summary.props.accessibilityLabel).not.toContain(
      'Synthetic Watch App',
    );
    expect(summary.props.accessibilityLabel).not.toContain('Asia/Seoul');
    expect(screen.getByText(formattedValue)).toBeTruthy();
    expect(screen.queryByText('최근 날짜별 기록')).toBeNull();
    expect(screen.queryByText(`일별 집계 · ${unit}`)).toBeNull();
    expect(
      screen.queryByTestId(`overview-metric-chart-${metric}-details`),
    ).toBeNull();
    expect(
      screen.queryByTestId(`overview-metric-chart-${metric}-selected-point`),
    ).toBeNull();
    if (metric === 'sleep') {
      expect(screen.queryByTestId('overview-sleep-stage-timeline')).toBeNull();
      expect(screen.getByText('기록된 수면 단계가 없어요.')).toBeVisible();
    } else {
      const label = screen.getByTestId(`overview-metric-chart-${metric}-plot`)
        .props.accessibilityLabel;
      expect(label).toContain('출처: 건강 기록');
      expect(label).toContain(formattedValue);
    }
    expect(projection.latest?.value).toBe(measuredValue);
    expect(projection.unit).toBe(unit);
    expect(screen.queryByText(/Synthetic Watch App|Asia\/Seoul/u)).toBeNull();
    expect(projection).toMatchObject({
      unit,
      source: 'Synthetic Watch App',
      timeZone: 'Asia/Seoul',
      latest: { value: measuredValue },
    });
  },
);
