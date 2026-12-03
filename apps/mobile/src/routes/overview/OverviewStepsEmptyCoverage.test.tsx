import { render, screen } from '@testing-library/react-native';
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
    '일부 기록만 표시하고 있어요.',
    '최근 14일과 오늘에 기록이 없어요.',
  ],
  [
    'ready',
    '최근 14일과 오늘에 기록이 없어요.',
    '일부 기록만 표시하고 있어요.',
  ],
] as const)(
  'distinguishes Steps without a total in state %s',
  async (stepsStatus, shown, hidden) => {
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

    expect(screen.getByText(shown)).toBeVisible();
    expect(screen.queryByText(hidden)).toBeNull();
    if (stepsStatus === 'partial-empty')
      expect(screen.queryByText('표시할 기록이 없어요.')).toBeNull();
    else expect(screen.getByText('표시할 기록이 없어요.')).toBeVisible();
    expect(screen.queryByText('0걸음')).toBeNull();
  },
);
