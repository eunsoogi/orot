import { render, screen } from '@testing-library/react-native';
import { ChartPlot } from '../../ui/charts';
import {
  OverviewMetricCard,
  OverviewMetricStatusCard,
} from './OverviewMetricCard';
import { metricCardProjection } from './overviewMetricCardFixture';

jest.mock('../../ui/charts', () => ({
  ChartPlot: jest.fn(() => null),
}));

beforeEach(() => jest.mocked(ChartPlot).mockClear());

test.each([
  ['steps', '걸음'],
  ['bodyMass', 'kg'],
  ['workouts', '분'],
  ['bloodPressure', 'mmHg'],
] as const)(
  'shows a unit-bearing dash only for confirmed empty %s',
  async (metric, unit) => {
    const { rerender } = await render(
      <OverviewMetricStatusCard
        metric={metric}
        width={320}
        state="settled"
        message="No records."
        showMissingReading
      />,
    );
    expect(
      screen.getByTestId(`overview-metric-missing-${metric}`),
    ).toHaveTextContent(`- ${unit}`);
    expect(ChartPlot).not.toHaveBeenCalled();

    await rerender(
      <OverviewMetricStatusCard
        metric={metric}
        width={320}
        state="error"
        message="Could not load."
      />,
    );
    expect(
      screen.queryByTestId(`overview-metric-missing-${metric}`),
    ).toBeNull();
    expect(screen.getByText('Could not load.')).toBeTruthy();
  },
);

test('keeps the older latest value when the visible chart window is empty', async () => {
  const metric = {
    ...metricCardProjection('bodyMass', 71.2),
    days: [{ date: '2026-10-21', value: null, partial: false }],
  };
  await render(<OverviewMetricCard metric={metric} width={320} />);
  expect(
    screen.getByTestId('overview-metric-summary-bodyMass').props
      .accessibilityLabel,
  ).toContain('71.2 kg');
  expect(screen.getByTestId('overview-metric-status-bodyMass')).toBeTruthy();
  expect(ChartPlot).not.toHaveBeenCalled();
});
