import { render, screen, within } from '@testing-library/react-native';
import { ChartPlot } from '../../ui/charts';
import { OverviewMetrics } from './OverviewMetrics';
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

test.each([
  [
    'partial-empty',
    '저장된 걸음수는 있지만 날짜별로 표시할 수 없어요.',
    '최근 14일과 오늘에 기록이 없어요.',
  ],
  [
    'ready',
    '최근 14일과 오늘에 기록이 없어요.',
    '저장된 걸음수는 있지만 날짜별로 표시할 수 없어요.',
  ],
] as const)(
  'distinguishes Steps without a total in state %s',
  async (stepsStatus, shown, hidden) => {
    jest.mocked(ChartPlot).mockClear();
    mocked.mockReturnValue({
      selection: ['steps'],
      metrics: {},
      quantityTruncated: false,
      state: 'ready',
      stepsStatus,
      retry: jest.fn(),
      save: jest.fn(),
    });

    await render(<OverviewMetrics />);

    const card = within(screen.getByTestId('overview-metric-steps'));
    expect(card.getByText(shown)).toBeVisible();
    expect(screen.queryByText(hidden)).toBeNull();
    // Exactly one sentence: no generic chart status and no chart frame.
    expect(
      card.getByTestId('overview-metric-status-steps-message'),
    ).toHaveTextContent(shown);
    expect(screen.queryByText('표시할 기록이 없어요.')).toBeNull();
    expect(screen.queryByText('일부 기록만 표시하고 있어요.')).toBeNull();
    expect(card.queryByTestId('overview-metric-chart-steps')).toBeNull();
    expect(jest.mocked(ChartPlot)).not.toHaveBeenCalled();
    expect(screen.queryByText('0걸음')).toBeNull();
  },
);
