import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet, Text, View } from 'react-native';
import { rangeData } from '../../ui/charts/testSupport/bloodPressureRangeFixture';
import { OverviewNextVisitCard } from '../OverviewNextVisitCard';
import { appointment } from '../../nextVisitQuestions/testSupport/fixtures';
import { MeasuredOverviewMetricChart } from './MeasuredOverviewMetricChart';
import { OverviewAnalysisSection } from './OverviewAnalysisSection';
import { OverviewMetricTiles } from './OverviewMetricTiles';

const size = { width: 700, height: 200 };
type Host = { props: { testID?: string } };
type Measured = (
  callback: (x: number, y: number, width: number, height: number) => void,
) => void;

beforeEach(() => {
  jest.spyOn(require('react-native'), 'useWindowDimensions').mockReturnValue({
    width: 740,
    height: 650,
    scale: 3,
    fontScale: 1,
  });
  // The native layout is known as soon as React has committed the views.
  jest
    .spyOn(View.prototype as unknown as { measure: Measured }, 'measure')
    .mockImplementation(function (this: Host, callback) {
      const tile = this.props.testID?.startsWith('overview-metric-tile-');
      callback(0, 0, tile ? 343 : size.width, size.height);
    } as Measured);
});
afterEach(() => jest.restoreAllMocks());

/** Everything drawn, before and after the later layout event of one host. */
async function settle(testID: string) {
  const first = JSON.stringify(screen.toJSON());
  await fireEvent(screen.getByTestId(testID), 'layout', {
    nativeEvent: { layout: { ...size, x: 0, y: 0 } },
  });
  return { first, last: JSON.stringify(screen.toJSON()) };
}

test('the next visit and its questions start side by side', async () => {
  await render(
    <OverviewNextVisitCard
      appointment={appointment}
      appointmentState="ready"
      onOpenSchedule={jest.fn()}
    >
      <Text>questions</Text>
    </OverviewNextVisitCard>,
  );
  const { first, last } = await settle('overview-next-visit-panel');
  expect(first).toBe(last);
});

test('the two launchers start side by side', async () => {
  await render(
    <OverviewAnalysisSection
      widgets={['possibilities', 'health-summary']}
      reports={{ possibilities: undefined, 'health-summary': undefined }}
    />,
  );
  const { first, last } = await settle('overview-report-launchers');
  expect(first).toBe(last);
});

test('the grid starts with its placed tiles and drawn charts', async () => {
  await render(
    <OverviewMetricTiles
      choices={['bloodPressure', 'steps']}
      renderTile={metric => (
        <MeasuredOverviewMetricChart
          metric={metric === 'steps' ? 'steps' : 'bloodPressure'}
          data={rangeData(120, 80)}
          compactDashboard={false}
        />
      )}
    />,
  );
  const tile = screen.getByTestId('overview-metric-tile-steps');
  expect(StyleSheet.flatten(tile.props.style)).toMatchObject({
    position: 'absolute',
    top: 0,
  });
  const { first, last } = await settle(
    'overview-metric-chart-container-bloodPressure',
  );
  expect(first).toBe(last);
});
