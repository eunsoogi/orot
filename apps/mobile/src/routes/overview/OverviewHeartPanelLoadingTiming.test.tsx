import '../../../test-support/mocks/unfocusedNavigator';
import { act, render, screen, within } from '@testing-library/react-native';
import { t } from '../../i18n';
import { OverviewHeartPanel } from './OverviewHeartPanel';
import { createMetric } from './testSupport/overviewMetricLayoutFixtures';
import type { WorkoutPeriodResult } from '../../healthkit/workoutPeriodNativeRead';
import {
  useStartupOverviewGroupReceipt,
  useStartupOverviewSelectionReceipt,
} from '../../appEntry/StartupOverviewViewReceipts';
import {
  StartupInitialEntry,
  StartupOverviewCanonicalEntry,
} from '../../appEntry/StartupOverviewCanonicalEntry';
import type { StartupOverviewFrame } from '../../appEntry/startupOverviewSettlement';
import type { StartupOverviewReportOwner } from './StartupOverviewReportPreparation';
import { useContext, useEffect } from 'react';

jest.mock('../../appEntry/StartupOverviewViewReceipts', () => {
  const actual = jest.requireActual(
    '../../appEntry/StartupOverviewViewReceipts',
  );
  return {
    ...actual,
    useStartupOverviewGroupReceipt: jest.fn(
      actual.useStartupOverviewGroupReceipt,
    ),
  };
});

const loadingLabel = t('healthRecords.loading');
const heartRate = createMetric('heartRate');
const workout: WorkoutPeriodResult = {
  status: 'available',
  minimum: 70,
  mean: 120,
  maximum: 141,
  sampleCount: 3,
  firstSampleAtMs: 111,
  lastSampleAtMs: 222,
  fromInclusive: '2035-01-01T00:00:00.000Z',
  toExclusive: '2035-01-08T00:00:00.000Z',
  membershipRevision: 'v1:' + '0'.repeat(64),
};
const panel = () => within(screen.getByTestId('overview-heart-panel'));
const workoutRow = () =>
  screen.getByTestId('overview-workout-heart-rate-result');
const reload = 'overview-metric-workoutHeartRate-retry';

// Literal milliseconds (delay 300, minimum 500, time-out 10 000) pin the
// shared timing instead of restating the shared constant.
beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

test('pending rows follow the shared delay and are never announced', async () => {
  await render(<OverviewHeartPanel width={304} state="loading" metrics={{}} />);
  // Before the delay the rows keep their height but nothing is shown or read.
  expect(panel().queryAllByLabelText(loadingLabel)).toHaveLength(0);
  expect(
    panel().getByTestId('overview-widget-skeleton-heartRate', {
      includeHiddenElements: true,
    }),
  ).toBeTruthy();
  await act(async () => jest.advanceTimersByTime(299));
  expect(panel().queryAllByLabelText(loadingLabel)).toHaveLength(0);
  await act(async () => jest.advanceTimersByTime(1));
  // Four skeletons, one loading sentence: only the first row names it.
  expect(panel().getAllByLabelText(loadingLabel)).toHaveLength(1);
  expect(
    within(screen.getByTestId('overview-metric-heartRate')).getByLabelText(
      loadingLabel,
    ),
  ).toBeTruthy();
  expect(panel().queryAllByRole('alert')).toHaveLength(0);
});

test('a shown pending row stays for the minimum before its value', async () => {
  const view = await render(
    <OverviewHeartPanel width={304} state="loading" metrics={{}} />,
  );
  await act(async () => jest.advanceTimersByTime(300));
  await act(async () =>
    view.rerender(
      <OverviewHeartPanel
        width={304}
        state="ready"
        metrics={{ heartRate }}
        workout={workout}
      />,
    ),
  );
  expect(screen.queryByText('120 BPM')).toBeNull();
  await act(async () => jest.advanceTimersByTime(499));
  expect(screen.queryByText('120 BPM')).toBeNull();
  await act(async () => jest.advanceTimersByTime(1));
  expect(workoutRow()).toHaveTextContent('120 BPM');
  expect(panel().queryAllByLabelText(loadingLabel)).toHaveLength(0);
});

test('a pending workout shows a quiet failure without a separate action at timeout', async () => {
  const view = await render(
    <OverviewHeartPanel width={304} state="ready" metrics={{ heartRate }} />,
  );
  await act(async () => jest.advanceTimersByTime(9_999));
  expect(panel().queryByText(t('chart.state.error'))).toBeNull();
  await act(async () => jest.advanceTimersByTime(1));
  expect(workoutRow()).toHaveTextContent('—');
  expect(panel().queryAllByRole('alert')).toHaveLength(0);
  expect(screen.queryByTestId(reload)).toBeNull();
  await view.rerender(
    <OverviewHeartPanel
      width={304}
      state="ready"
      metrics={{ heartRate }}
      workout={workout}
    />,
  );
  expect(workoutRow()).toHaveTextContent('120 BPM');
});

test('rows waiting on the section read fail quietly; the section owns that alert', async () => {
  await render(<OverviewHeartPanel width={304} state="loading" metrics={{}} />);
  await act(async () => jest.advanceTimersByTime(10_000));
  // Every row failed together: the panel folds to one quiet line.
  expect(panel().getAllByText(t('chart.state.error'))).toHaveLength(1);
  expect(panel().queryAllByText(t('overview.metricError'))).toHaveLength(0);
  expect(screen.queryByTestId('overview-heart-subrows')).toBeNull();
  expect(panel().queryAllByRole('alert')).toHaveLength(0);
  expect(screen.queryByTestId(reload)).toBeNull();
});

test('a display-only section time-out leaves the workout receipt to the read', async () => {
  const receipt = jest.mocked(useStartupOverviewGroupReceipt);
  receipt.mockClear();
  await render(
    <OverviewHeartPanel
      width={304}
      state="failed"
      receiptState="loading"
      metrics={{}}
    />,
  );
  expect(panel().getAllByText(t('chart.state.error'))).toHaveLength(1);
  expect(receipt).toHaveBeenLastCalledWith('workoutHeart', undefined);
});

const startupOwner = {} as StartupOverviewReportOwner;
const startupSelection: StartupOverviewFrame['selection'] = {
  state: 'resolved',
  expects: new Set(['workoutHeart']),
};

/** The first At a Glance under the startup splash, waiting for the workout. */
function FirstDisplay({ result }: { readonly result?: WorkoutPeriodResult }) {
  const entry = useContext(StartupInitialEntry);
  useEffect(() => {
    entry?.classify('url', 'settled');
    entry?.classify('reply', 'settled');
    entry?.classify('reminders', 'settled');
  }, [entry]);
  useStartupOverviewSelectionReceipt(startupSelection);
  useStartupOverviewGroupReceipt('nextVisit', 'verified-empty');
  useStartupOverviewGroupReceipt('savedVisitQuestions', 'verified-empty');
  useStartupOverviewGroupReceipt('dailySummary', 'verified-empty');
  useStartupOverviewGroupReceipt('ordinary', 'ready');
  return (
    <OverviewHeartPanel
      width={304}
      state="ready"
      metrics={{ heartRate }}
      workout={result}
    />
  );
}
const firstDisplay = (result?: WorkoutPeriodResult) => (
  <StartupOverviewCanonicalEntry reportOwner={startupOwner}>
    <FirstDisplay result={result} />
  </StartupOverviewCanonicalEntry>
);
const splash = () => screen.queryByTestId('startup-surface');

test.each([
  ['a value', workout, '120 BPM'],
  ['no measurement', { status: 'emptyVisible' }, '– BPM'],
  [
    'a failed read',
    { status: 'unavailable' },
    t('overview.workoutHeartUnavailable'),
  ],
] as const)(
  'the splash hides on %s without a loading skeleton behind it',
  async (_name, result, text) => {
    const view = await render(firstDisplay());
    // The covered row passed the delay, so its skeleton is already mounted.
    await act(async () => jest.advanceTimersByTime(400));
    expect(splash()).toBeVisible();
    await view.rerender(firstDisplay(result));
    // Receipts of one commit are collected in a microtask.
    await act(async () => jest.advanceTimersByTime(0));
    expect(splash()).toBeNull();
    expect(workoutRow()).toHaveTextContent(text);
    expect(panel().queryAllByLabelText(loadingLabel)).toHaveLength(0);
  },
);

test('a workout read that never ends shows its failure, and a late value still appears', async () => {
  const view = await render(firstDisplay());
  await act(async () => jest.advanceTimersByTime(10_000));
  expect(splash()).toBeNull();
  // The row itself reached the shared time-out, never an endless skeleton.
  expect(workoutRow()).toHaveTextContent('—');
  await view.rerender(firstDisplay(workout));
  await act(async () => jest.advanceTimersByTime(500));
  expect(workoutRow()).toHaveTextContent('120 BPM');
  expect(splash()).toBeNull();
});
