import { fireEvent, render, screen } from '@testing-library/react-native';
import { Dimensions } from 'react-native';
import type { HealthObservationMonthChart } from '@orot/storage';
import { HealthRecordsLineChart } from '../HealthRecordsLineChart';
import { mapBloodPressureCorrelation } from '../bloodPressure/mapper';
import { correlation } from '../bloodPressure/testSupport';
import { buildHealthChartSeries } from '../healthRecordsChartModel';
import {
  classifyHealthObservation,
  groupBloodPressureObservations,
} from '../healthRecordsLibraryModel';
import { buildHealthRecordsMonthChart } from '../healthRecordsMonthChart';
import { chartRows } from '../../ui/charts/model';

jest.mock('react-native-chart-kit/v2', () => {
  const { View } = require('react-native');
  return {
    ChartKitProvider: ({ children }: { children: React.ReactNode }) => children,
    LineChart: (props: object) => <View {...props} testID="line-renderer" />,
    BarChart: (props: object) => <View {...props} testID="bar-renderer" />,
  };
});

beforeEach(() => {
  Dimensions.set({
    window: { width: 390, height: 844, scale: 3, fontScale: 1 },
  });
});

/** Synthetic pairs: day 1 keeps the imported spaced concept, day 4 the older
 * underscored spelling of the same components. */
function mixedSpellings() {
  const measuredAt = (day: number) => new Date(2026, 9, day, 9).toISOString();
  return [1, 4].flatMap(day =>
    mapBloodPressureCorrelation(
      correlation('mixed-' + day),
      '2026-10-12T00:00:00Z',
    ).observations.map(observation => ({
      ...observation,
      effectiveAt: measuredAt(day),
      concept:
        day === 4
          ? observation.concept.replace(/ /gu, '_')
          : observation.concept,
    })),
  );
}

test('only the spaced concepts are blood pressure; underscores are other', () => {
  const observations = mixedSpellings();
  expect(new Set(observations.map(item => item.concept)).size).toBe(4);
  expect(observations.map(classifyHealthObservation)).toEqual([
    'blood_pressure',
    'blood_pressure',
    'other',
    'other',
  ]);
  const series = buildHealthChartSeries('blood_pressure', observations);
  expect(series.map(item => [item.key, item.points.length])).toEqual([
    ['systolic', 1],
    ['diastolic', 1],
  ]);
});

test('the records line chart draws only the spaced reading, once per component', async () => {
  await render(
    <HealthRecordsLineChart
      category="blood_pressure"
      observations={mixedSpellings()}
    />,
  );
  await fireEvent(
    screen.getByTestId('health-record-chart-plot-row'),
    'layout',
    { nativeEvent: { layout: { width: 138 } } },
  );
  const chart = screen.getByTestId('line-renderer', {
    includeHiddenElements: true,
  });
  // Day 4 uses underscores, so only day 1 is plotted.
  expect(chart.props.data).toHaveLength(1);
  expect(screen.getAllByText(/^수축기 \(/u)).toHaveLength(1);
  expect(screen.getAllByText(/^이완기 \(/u)).toHaveLength(1);
});

test('the month chart keeps one legend entry and line per component', () => {
  const at = (day: number) => new Date(2026, 10, day).toISOString();
  const row = (day: number, concept: string, mean: number) => ({
    effectiveAt: at(day),
    concept,
    unit: 'mmHg',
    source: JSON.stringify(['imported', 'healthkit', 'cuff', 'cuff']),
    sampleCount: 1,
    min: mean,
    max: mean,
    mean,
    sum: mean,
  });
  const projection: HealthObservationMonthChart = {
    kind: 'quantity',
    rows: [
      row(1, 'blood pressure systolic', 120),
      row(1, 'blood pressure diastolic', 80),
      row(4, 'blood_pressure_systolic', 124),
      row(4, 'blood_pressure_diastolic', 82),
    ],
  };
  const { data } = buildHealthRecordsMonthChart(
    'blood_pressure',
    { fromInclusive: at(1), toInclusive: at(30) },
    projection,
  );
  expect(data.series.map(item => [item.label, item.points.length])).toEqual([
    ['수축기', 1],
    ['이완기', 1],
  ]);
  expect(() => chartRows(data, 'time')).not.toThrow();
});

test('differently cased concepts are other records, not a mislabeled reading', () => {
  const observations = mixedSpellings()
    .slice(0, 2)
    .map(observation => ({
      ...observation,
      concept: observation.concept.toUpperCase(),
    }));
  expect(observations.map(classifyHealthObservation)).toEqual([
    'other',
    'other',
  ]);
  expect(groupBloodPressureObservations(observations)).toEqual([]);
  expect(buildHealthChartSeries('blood_pressure', observations)).toEqual([]);
});
