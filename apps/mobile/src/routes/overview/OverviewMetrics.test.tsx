import { useContext } from 'react';
import { Text } from 'react-native';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { OverviewHealthConnectionAction } from './OverviewHealthConnectionAction';
import { OverviewMetrics } from './OverviewMetrics';
import { OverviewArtifactWidget } from './OverviewArtifactWidget';
import { useOverviewMetrics } from './useOverviewMetrics';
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

test('formats recent comparison units without exposing projection provenance', async () => {
  const dates = (first: number) =>
    Array.from(
      { length: 7 },
      (_, offset) => `2026-10-${String(first + offset).padStart(2, '0')}`,
    );
  const projection: OverviewMetricProjection = {
    metric: 'steps',
    unit: 'count',
    source: 'Synthetic Watch App',
    measuredAt: '2026-10-14T10:00:00Z',
    timeZone: 'Asia/Seoul',
    latest: { date: '2026-10-14', value: 500 },
    days: [],
    comparison: {
      previous: 1000.4,
      recent: 1234.4,
      previousCoverage: 7,
      recentCoverage: 6,
      previousDates: dates(1),
      recentDates: dates(8),
    },
  };
  mocked.mockReturnValue({
    selection: ['steps', 'sleep'],
    metrics: { steps: projection },
    quantityTruncated: false,
    state: 'ready',
    retry: jest.fn(),
    save: jest.fn(),
  });

  await render(<OverviewMetrics />);

  const recentChange = screen.getByTestId('overview-recent-change-steps');
  expect(recentChange).toHaveTextContent(/234걸음 더 걸었어요/u);
  expect(recentChange.props.accessibilityLabel).toContain('1,000걸음');
  expect(recentChange.props.accessibilityLabel).toContain('1,234걸음');
  expect(recentChange.props.accessibilityLabel).not.toContain(
    'Synthetic Watch App',
  );
  expect(recentChange.props.accessibilityLabel).not.toContain('Asia/Seoul');
  expect(recentChange).not.toHaveTextContent(
    /Synthetic Watch App|Asia\/Seoul|count/u,
  );
  expect(projection).toMatchObject({
    unit: 'count',
    source: 'Synthetic Watch App',
    timeZone: 'Asia/Seoul',
    latest: { value: 500 },
    comparison: { previous: 1000.4, recent: 1234.4 },
  });
});

test('shows accessible gaps and delegates editing to a separate route', async () => {
  const open = jest.fn();
  mocked.mockReturnValue({
    selection: ['sleep', 'heartRate'],
    metrics: {
      heartRate: {
        metric: 'heartRate',
        unit: 'count/min',
        source: 'Watch',
        measuredAt: '2026-10-14T10:00:00Z',
        timeZone: 'UTC',
        latest: { date: '2026-10-14', value: 70 },
        days: [
          { date: '2026-10-14', value: 70, partial: false },
          { date: '2026-10-15', value: null, partial: true },
        ],
        comparison: null,
      },
    },
    state: 'ready',
    quantityTruncated: false,
    retry: jest.fn(),
    save: jest.fn(),
  });
  await render(<OverviewMetrics onEdit={open} />);
  expect(screen.queryByText('오늘 진행 중')).toBeNull();
  expect(
    screen.queryByTestId('overview-metric-chart-heartRate-selected-point'),
  ).toBeNull();
  expect(
    screen.queryByTestId('overview-metric-chart-heartRate-details'),
  ).toBeNull();
  expect(
    screen.queryByTestId('overview-metric-chart-heartRate-plot'),
  ).toBeNull();
  expect(screen.getByText('70 BPM')).toBeVisible();
  await fireEvent.press(screen.getByRole('button', { name: '편집' }));
  expect(open).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('checkbox')).toBeNull();
});

test('owned report slots keep their identity and order independent of old report settings', async () => {
  const snapshot = {
    state: 'ready' as const,
    selection: ['sleep'] as const,
    metrics: {},
    quantityTruncated: false,
    retry: jest.fn(),
    save: jest.fn(),
  };
  const configured = ['possibilities', 'sleep', 'health-summary'] as const;
  mocked.mockReturnValue({ ...snapshot, widgets: configured });
  const create = jest.fn();
  const view = await render(
    <OverviewMetrics
      diseasePossibilityWidget={
        <OverviewArtifactWidget
          intent="possibilities"
          state={{ status: 'empty' }}
          onCreate={create}
        />
      }
      healthSummaryWidget={
        <OverviewArtifactWidget
          intent="health-summary"
          state={{ status: 'empty' }}
          onCreate={create}
        />
      }
    />,
  );
  const disease = 'overview-disease-widget-slot';
  const summary = 'overview-summary-widget-slot';
  const noAuthorizedBody = (
    <OverviewMetrics
      diseasePossibilityWidget={<Text>질병 가능성</Text>}
      healthSummaryWidget={<Text>건강 기록 요약</Text>}
    />
  );
  const shell = screen.getByTestId(summary);
  const diseaseShell = screen.getByTestId(disease);
  for (const state of ['loading', 'failed'] as const) {
    mocked.mockReturnValue({ ...snapshot, widgets: configured, state });
    await view.rerender(noAuthorizedBody);
    expect(screen.getByTestId(summary)).toBe(shell);
    expect(screen.getByTestId(disease)).toBe(diseaseShell);
    expect(within(shell).getByText('건강 기록 요약')).toBeVisible();
    expect(within(diseaseShell).getByText('질병 가능성')).toBeVisible();
    expect(screen.getByTestId('overview-metric-grid').children).toEqual([
      screen.getByTestId('overview-metric-tile-sleep'),
    ]);
    expect(screen.getByTestId('overview-report-launchers').children).toEqual(
      ['possibilities', 'health-summary'].map(choice =>
        screen.getByTestId(`overview-metric-tile-${choice}`),
      ),
    );
    expect(
      screen.queryByTestId('overview-artifact-health-summary-create'),
    ).toBeNull();
    expect(screen.queryByTestId('overview-create-possibility')).toBeNull();
  }
  mocked.mockReturnValue({
    ...snapshot,
    widgets: ['possibilities', 'sleep'],
  });
  await view.rerender(noAuthorizedBody);
  expect(screen.getByTestId(summary)).toBe(shell);
  expect(screen.getByTestId(disease)).toBe(diseaseShell);
});

test('links to health data for a confirmed empty snapshot, not a failed read', async () => {
  const snapshot = {
    state: 'ready' as const,
    selection: ['sleep'] as const,
    metrics: {},
    quantityTruncated: false,
    retry: jest.fn(),
    save: jest.fn(),
  };
  mocked.mockReturnValue(snapshot);
  const onEdit = jest.fn();
  const onConnect = jest.fn();
  function AnalysisActionProbe() {
    const action = useContext(OverviewHealthConnectionAction);
    return <Text>{action === onConnect ? 'heading action' : 'fallback'}</Text>;
  }
  const metrics = (connection?: () => void) => (
    <OverviewMetrics
      onEdit={onEdit}
      onConnectHealthData={connection}
      dailyReportTemplate={<AnalysisActionProbe />}
    />
  );
  const view = await render(metrics(onConnect));
  expect(screen.getByText('heading action')).toBeVisible();
  await fireEvent.press(
    screen.getByRole('button', { name: '건강 데이터 연결' }),
  );
  expect(onConnect).toHaveBeenCalledTimes(1);
  expect(onEdit).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: '편집' }));
  expect(onEdit).toHaveBeenCalledTimes(1);
  await view.rerender(metrics());
  expect(screen.getByText('fallback')).toBeVisible();
  expect(screen.queryByRole('button', { name: '건강 데이터 연결' })).toBeNull();
  for (const state of ['loading', 'failed'] as const) {
    mocked.mockReturnValue({ ...snapshot, state });
    await view.rerender(metrics(onConnect));
    expect(screen.getByText('fallback')).toBeVisible();
    expect(
      screen.queryByRole('button', { name: '건강 데이터 연결' }),
    ).toBeNull();
  }
});
