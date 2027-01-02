import { mountedRangeDrawings } from '../../ui/charts/testSupport/rangeDrawing';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { Dimensions } from 'react-native';
import { normalizeBloodPressureValue } from '../../healthkit/bloodPressure/units';
import { formatRangeAxisValue } from '../../ui/charts/format';
import { OverviewMetricCard } from './OverviewMetricCard';
import { projectOverviewBloodPressure } from './overviewBloodPressure';
import {
  bloodPressureReport,
  syntheticPressure,
} from './testSupport/overviewBloodPressureFixture';

beforeEach(() => {
  Dimensions.set({
    window: { width: 390, height: 844, scale: 3, fontScale: 1 },
  });
});

test('kPa readings stored unrounded show whole mmHg on the value axis', async () => {
  // Synthetic 17/11 kPa, converted on import without rounding.
  const systolic = normalizeBloodPressureValue(17, 'kPa').value;
  const diastolic = normalizeBloodPressureValue(11, 'kPa').value;
  expect(Number.isInteger(systolic)).toBe(false);
  const { projection } = projectOverviewBloodPressure(
    bloodPressureReport,
    syntheticPressure('2026-12-14T08:00:00Z', systolic, diastolic),
  );
  await render(<OverviewMetricCard metric={projection!} width={320} />);
  await fireEvent(
    screen.getByTestId('overview-metric-chart-container-bloodPressure'),
    'layout',
    { nativeEvent: { layout: { width: 288, height: 176 } } },
  );
  expect(screen.getByTestId('overview-blood-pressure-pair')).toHaveTextContent(
    '128\u2060/\u206083',
  );
  const ticks = mountedRangeDrawings()
    .flatMap(plot => plot.labels.map(label => label.text))
    .filter(text => /^\d+(\.\d+)?$/u.test(text));
  expect(ticks).toEqual(['83', '128']);
});

test('other range charts keep one decimal on the value axis', () => {
  expect(formatRangeAxisValue(82.5, false)).toBe('82.5');
  expect(formatRangeAxisValue(82.5, false, true)).toBe('83');
});
