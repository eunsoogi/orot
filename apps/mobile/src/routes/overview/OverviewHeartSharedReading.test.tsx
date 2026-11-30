import { render, screen, within } from '@testing-library/react-native';
import { OverviewHeartPanel } from './OverviewHeartPanel';
import type { WorkoutPeriodResult } from '../../healthkit/workoutPeriodNativeRead';
import { t } from '../../i18n';

jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: () => true,
}));

const readings = [
  'heartRate',
  'restingHeartRate',
  'walkingHeartRate',
  'workoutHeartRate',
] as const;
const fixture = {
  metric: 'heartRate',
  unit: 'count/min',
  source: 'Synthetic source',
  latest: { date: '2035-01-14', value: 74.9 },
  measuredAt: null,
  timeZone: 'Asia/Seoul',
  days: [],
  comparison: null,
} as const;
const workout: WorkoutPeriodResult = {
  status: 'available',
  minimum: 100,
  mean: 123.8,
  maximum: 140,
  sampleCount: 3,
  firstSampleAtMs: 111,
  lastSampleAtMs: 222,
  fromInclusive: '2035-01-01T00:00:00.000Z',
  toExclusive: '2035-01-08T00:00:00.000Z',
  membershipRevision: 'v1:' + '0'.repeat(64),
};
const row = (metric: (typeof readings)[number]) =>
  within(screen.getByTestId(`overview-metric-${metric}`));

test('a failed shared read and a completed empty read use the common text in all four heart rows', async () => {
  const ui = await render(
    <OverviewHeartPanel
      width={304}
      metrics={{}}
      state="failed"
      workout={{ status: 'unavailable' }}
    />,
  );
  for (const metric of readings) {
    expect(row(metric).getByText(t('overview.metricError'))).toBeVisible();
  }
  await ui.rerender(
    <OverviewHeartPanel
      width={304}
      metrics={{}}
      state="ready"
      workout={{ status: 'emptyVisible' }}
    />,
  );
  for (const metric of readings) {
    expect(row(metric).getByText(t('overview.metricEmpty'))).toBeVisible();
  }
});

test('all pending rows use the same skeleton and settled values share BPM formatting', async () => {
  const ui = await render(
    <OverviewHeartPanel width={304} state="loading" metrics={{}} />,
  );
  for (const metric of readings) {
    expect(
      screen.getByTestId(`overview-widget-skeleton-${metric}`, {
        includeHiddenElements: true,
      }),
    ).toBeOnTheScreen();
  }
  // A settled source can render without making the other sources wait.
  await ui.rerender(
    <OverviewHeartPanel
      width={304}
      state="ready"
      metrics={{ heartRate: fixture }}
    />,
  );
  expect(row('heartRate').getByText('74 BPM')).toBeVisible();
  expect(
    screen.getByTestId('overview-widget-skeleton-workoutHeartRate', {
      includeHiddenElements: true,
    }),
  ).toBeOnTheScreen();
  await ui.rerender(
    <OverviewHeartPanel
      width={304}
      state="ready"
      metrics={{ heartRate: fixture }}
      workout={workout}
    />,
  );
  expect(row('heartRate').getByText('74 BPM')).toBeVisible();
  expect(row('workoutHeartRate').getByText('123 BPM')).toBeVisible();
  expect(
    row('restingHeartRate').getByText(t('overview.metricEmpty')),
  ).toBeVisible();
});

test('one unavailable source does not replace another source’s verified reading', async () => {
  await render(
    <OverviewHeartPanel
      width={304}
      metrics={{ heartRate: fixture }}
      state="ready"
      workout={{ status: 'unavailable' }}
    />,
  );
  expect(row('heartRate').getByText('74 BPM')).toBeVisible();
  expect(
    row('workoutHeartRate').getByText(t('overview.metricError')),
  ).toBeVisible();
});
