import { render, screen, within } from '@testing-library/react-native';
import { appColors } from '../../layout/appColors';
import { appFontSizes } from '../../layout/appTypography';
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
  ['sleep', '시간 –분'],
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
    ).toHaveTextContent(metric === 'sleep' ? `–${unit}` : `– ${unit}`);
    expect(
      screen.getByTestId(`overview-metric-empty-plot-${metric}`),
    ).toBeTruthy();
    if (metric !== 'sleep') {
      expect(
        screen.getByTestId(`overview-metric-empty-axis-${metric}`),
      ).toHaveTextContent(/\d{1,2}\/\d{1,2}/u);
    }
    if (metric === 'bloodPressure')
      expect(screen.getByText('점선: 측정 공백')).toBeTruthy();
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
    expect(
      screen.queryByTestId(`overview-metric-empty-plot-${metric}`),
    ).toBeNull();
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
  expect(
    screen.getByTestId('overview-metric-empty-axis-bodyMass'),
  ).toHaveTextContent('10/21');
  expect(ChartPlot).not.toHaveBeenCalled();
});

test('empty and measured sleep use the same smaller and lighter unit typography', async () => {
  const { rerender } = await render(
    <OverviewMetricStatusCard
      metric="sleep"
      width={320}
      state="settled"
      message="No sleep records."
      showMissingReading
    />,
  );
  const empty = screen.getByTestId('overview-metric-missing-sleep');
  expect(empty).toHaveStyle({
    fontSize: appFontSizes.display,
    fontWeight: '700',
  });
  const unitStyle = {
    fontSize: appFontSizes.title1,
    fontWeight: '400',
    color: appColors.secondary,
  } as const;
  for (const unit of ['시간', '분']) {
    expect(within(empty).getByText(unit)).toHaveStyle(unitStyle);
  }
  await rerender(
    <OverviewMetricCard
      metric={metricCardProjection('sleep', 68)}
      width={320}
    />,
  );
  const measured = screen.getByTestId('overview-metric-summary-sleep');
  for (const unit of ['시간', '분']) {
    expect(within(measured).getByText(unit)).toHaveStyle(unitStyle);
  }
});
