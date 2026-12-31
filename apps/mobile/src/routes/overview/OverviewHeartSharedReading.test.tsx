import '../../../test-support/mocks/focusedNavigator';
import { render, screen, within } from '@testing-library/react-native';
import { OverviewHeartPanel } from './OverviewHeartPanel';
import type { WorkoutPeriodResult } from '../../healthkit/workoutPeriodNativeRead';
import { t } from '../../i18n';
import { StartupOverviewViewReceipts } from '../../appEntry/StartupOverviewViewReceipts';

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

// Keep the fast-settlement path independent of host time. The loading-delay
// and minimum-visible paths are exercised explicitly in the timing suite.
beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

test('a failed shared read and a completed empty read each collapse to one sentence', async () => {
  const ui = await render(
    <OverviewHeartPanel
      width={304}
      metrics={{}}
      state="failed"
      workout={{ status: 'unavailable' }}
    />,
  );
  // One quiet line, not a failure sentence per row; the section announces it.
  const failed = within(screen.getByTestId('overview-heart-panel'));
  expect(failed.getAllByText(t('chart.state.error'))).toHaveLength(1);
  expect(failed.queryByText(t('overview.metricError'))).toBeNull();
  expect(failed.queryByText(t('overview.workoutHeartUnavailable'))).toBeNull();
  expect(failed.queryByTestId('overview-heart-subrows')).toBeNull();
  expect(failed.queryByRole('alert')).toBeNull();
  await ui.rerender(
    <OverviewHeartPanel
      width={304}
      metrics={{}}
      state="ready"
      workout={{ status: 'emptyVisible' }}
    />,
  );
  const panel = within(screen.getByTestId('overview-heart-panel'));
  expect(panel.getAllByText('– BPM')).toHaveLength(4);
  expect(panel.getAllByLabelText(/기록이 없어요\./u)).toHaveLength(4);
  expect(panel.queryByText('120 BPM')).toBeNull();
  expect(panel.queryByText('최근 심박수 기록이 없어요.')).toBeNull();
  expect(panel.getByTestId('overview-heart-empty-readings')).toBeTruthy();
  expect(panel.queryByText(t('overview.metricEmpty'))).toBeNull();
  expect(panel.queryByTestId('overview-heart-subrows')).toBeNull();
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
  expect(row('restingHeartRate').getByText('– BPM')).toBeVisible();
});

test('one unavailable source does not replace another source’s verified reading', async () => {
  const record = jest.fn(() => () => undefined);
  const sink = { record, selection: () => () => undefined };
  await render(
    <StartupOverviewViewReceipts.Provider value={sink}>
      <OverviewHeartPanel
        width={304}
        metrics={{ heartRate: fixture }}
        state="ready"
        workout={{ status: 'unavailable' }}
      />
    </StartupOverviewViewReceipts.Provider>,
  );
  // Its own text changes nothing about the startup receipt.
  expect(record).toHaveBeenCalledWith('workoutHeart', 'unavailable');
  expect(row('heartRate').getByText('74 BPM')).toBeVisible();
  // A refused read names its cause, offers no re-read and stays quiet.
  const refused = row('workoutHeartRate');
  expect(
    refused.getByText(t('overview.workoutHeartUnavailable')),
  ).toBeVisible();
  expect(refused.queryByText(t('overview.metricError'))).toBeNull();
  expect(refused.queryByRole('alert')).toBeNull();
  expect(refused.queryByRole('button')).toBeNull();
});

test('a verified workout keeps its value and source when the ordinary read fails', async () => {
  await render(
    <OverviewHeartPanel
      width={304}
      metrics={{}}
      state="failed"
      workout={workout}
    />,
  );

  // The panel names the failure once; each failed row keeps its title and
  // shows a mark that reads as not loaded.
  const panel = within(screen.getByTestId('overview-heart-panel'));
  expect(panel.getAllByText(t('chart.state.error'))).toHaveLength(1);
  expect(panel.queryAllByText(t('overview.metricError'))).toHaveLength(0);
  expect(panel.queryAllByRole('alert')).toHaveLength(0);
  expect(
    row('heartRate').getByLabelText(
      t('overview.heartPrimaryFailedLabel', {
        metric: t('overview.metricHeartRate'),
      }),
    ),
  ).toHaveTextContent('—');
  for (const metric of ['restingHeartRate', 'walkingHeartRate'] as const) {
    expect(
      row(metric).getByLabelText(t('overview.heartRowFailedLabel')),
    ).toHaveTextContent('—');
  }
  expect(row('workoutHeartRate').getByText('123 BPM')).toBeVisible();
  expect(
    row('workoutHeartRate').queryByText(t('overview.heartRowFailedMark')),
  ).toBeNull();
  expect(
    row('workoutHeartRate').getByLabelText(
      t('healthRecords.workoutHeartRate.associatedSource') + ', 123 BPM',
    ),
  ).toBeVisible();
});

test('retains each settled heart reading and its source while refreshing', async () => {
  const metrics = {
    heartRate: fixture,
    restingHeartRate: {
      ...fixture,
      metric: 'restingHeartRate',
      unit: 'BPM',
      source: 'Synthetic resting source',
      latest: { date: '2035-01-15', value: 58.2 },
    },
    walkingHeartRate: {
      ...fixture,
      metric: 'walkingHeartRate',
      unit: 'bpm',
      source: 'Synthetic walking source',
      latest: { date: '2035-01-16', value: 83.7 },
    },
  } as const;
  const ui = await render(
    <OverviewHeartPanel
      width={304}
      metrics={metrics}
      state="ready"
      workout={workout}
    />,
  );
  await ui.rerender(
    <OverviewHeartPanel
      width={304}
      metrics={metrics}
      state="refreshing"
      workout={workout}
    />,
  );

  for (const [metric, amount] of [
    ['heartRate', '74 BPM'],
    ['restingHeartRate', '58 BPM'],
    ['walkingHeartRate', '83 BPM'],
  ] as const) {
    const { latest, source } = metrics[metric];
    expect(row(metric).getByText(amount)).toBeVisible();
    expect(
      row(metric).getByLabelText(
        [amount, latest.date, t('chart.source', { source })].join(', '),
        { exact: false },
      ),
    ).toBeVisible();
  }
  expect(row('workoutHeartRate').getByText('123 BPM')).toBeVisible();
  expect(
    row('workoutHeartRate').getByLabelText(
      t('healthRecords.workoutHeartRate.associatedSource') + ', 123 BPM',
    ),
  ).toBeVisible();
});
