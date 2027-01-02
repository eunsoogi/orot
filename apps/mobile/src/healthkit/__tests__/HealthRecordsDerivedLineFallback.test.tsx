import {
  nativeHealthPlot,
  nativeHealthPlots,
  nativePlotModel,
} from '../../ui/charts/testSupport/nativeHealthPlotFixture';
import { mountedRangeMarks } from '../../ui/charts/testSupport/rangeDrawing';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { HealthRecordsLineChart } from '../HealthRecordsLineChart';
import { healthKitSample } from '../commonObservations/testSupport';
import {
  mapCommonObservationSample,
  toCommonObservationRecord,
} from '../commonObservations/mapper';

const at = (day: number, hour: number) =>
  new Date(2035, 0, day, hour).toISOString();

test.each([
  ['restingHeartRate', 'resting_heart_rate'],
  ['walkingHeartRateAverage', 'walking_heart_rate_average'],
] as const)(
  '%s uses only measured daily line points in preview and detail',
  async (feature, category) => {
    const measured = (id: string, day: number, hour: number, value: number) => {
      const result = mapCommonObservationSample(
        feature,
        healthKitSample(feature, {
          id,
          value,
          startDate: at(day, hour),
          endDate: at(day, hour + 1),
        }),
      );
      if (result.status !== 'mapped')
        throw new Error('Invalid synthetic estimate');
      return toCommonObservationRecord(result.observation, at(17, 20));
    };
    const observations = [
      measured('first', 12, 9, 65.5),
      measured('same-day', 12, 16, 84.5),
      measured('last', 14, 9, 93.9),
    ];
    const view = await render(
      <HealthRecordsLineChart
        category={category}
        observations={observations}
        preview
      />,
    );
    await fireEvent(
      screen.getByTestId('health-record-chart-plot-row'),
      'layout',
      {
        nativeEvent: { layout: { width: 320 } },
      },
    );
    for (const preview of [true, false]) {
      await view.rerender(
        <HealthRecordsLineChart
          category={category}
          observations={observations}
          preview={preview}
        />,
      );
      const model = nativePlotModel(nativeHealthPlot('line'));
      expect(
        model.lines.some(
          line => line.bridge && JSON.stringify(line.dash) === '[4,4]',
        ),
      ).toBe(true);
      expect(
        model.lines.filter(line => !line.bridge).flatMap(line => line.points),
      ).toHaveLength(2);
      expect(
        model.rows.filter(row => row.measured.length).map(row => row.sourceX),
      ).toEqual(['2035-01-12', '2035-01-14']);
      expect(mountedRangeMarks('span')).toHaveLength(0);
    }
    await view.rerender(
      <HealthRecordsLineChart category={category} observations={[]} preview />,
    );
    expect(
      nativeHealthPlots('line').flatMap(plot =>
        nativePlotModel(plot)
          .lines.filter(line => !line.bridge)
          .flatMap(line => line.points),
      ),
    ).toHaveLength(0);
  },
);
