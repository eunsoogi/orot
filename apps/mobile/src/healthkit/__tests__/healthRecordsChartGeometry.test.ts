import { resolveAppColors } from '../../layout/appColors';
import { nativeHealthPlotInput } from '../../ui/charts/nativeHealthPlotInput';
import type { ChartData } from '../../ui/charts/types';

// This verifies the actual shared bridge domain only. Final native label layout
// and collision remain a separate, mandatory native acceptance measurement.
test('the native chart receives unsampled irregular instants and endpoint labels', () => {
  const times = [0, 3, 10].map(day => Date.UTC(2026, 9, 1 + day));
  const data: ChartData = {
    metric: 'heartRate',
    coverage: {
      requested: 'synthetic',
      displayed: 'synthetic',
      status: 'ready',
    },
    series: [
      {
        id: 'heartRate',
        label: '심박수',
        style: 'primary',
        unit: 'count/min',
        points: times.map((time, index) => ({
          source: 'synthetic',
          x: new Date(time).toISOString(),
          value: 60 + index,
        })),
      },
    ],
  };
  const model = nativeHealthPlotInput({
    data,
    kind: 'line',
    lineAxis: 'time',
    palette: resolveAppColors('light'),
    scheme: 'light',
    fontScale: 1,
  });
  expect(model?.x).toEqual([times[0], times[2]]);
  expect(model?.rows.map(row => row.x)).toEqual(times);
  expect(model?.rows.map(row => row.measured[0]?.y)).toEqual([60, 61, 62]);
  expect(model?.xTicks.map(tick => tick.value)).toEqual(times);
  expect(model?.xTicks[0]?.label).toBeTruthy();
  expect(model?.xTicks[2]?.label).toBeTruthy();
});
