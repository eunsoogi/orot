import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import { StartupOverviewViewReceipts } from '../../appEntry/StartupOverviewViewReceipts';
import type { WorkoutPeriodResult } from '../../healthkit/workoutPeriodNativeRead';
import { t } from '../../i18n';
import { OverviewHeartPanel } from './OverviewHeartPanel';
import { createMetric } from './overviewMetricLayoutFixtures';

jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: () => false,
}));

const heartRate = createMetric('heartRate');
const reload = 'overview-metric-workoutHeartRate-retry';
const transientText = '운동 심박수 기록을 불러오지 못했어요.';
const refusedText = '운동 기록에 접근할 수 없어요.';
const focus = jest
  .spyOn(AccessibilityInfo, 'sendAccessibilityEvent')
  .mockImplementation(() => undefined);
const unavailable: WorkoutPeriodResult = { status: 'unavailable' };
const empty: WorkoutPeriodResult = { status: 'emptyVisible' };
const value: WorkoutPeriodResult = {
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
// The Jest Text mock is a class instance; its children name the target.
const focusedTitles = () =>
  focus.mock.calls.map(
    ([target]) =>
      (target as unknown as { props: { children: unknown } }).props.children,
  );
const quietLines = () => screen.queryAllByText(t('chart.state.error'));

beforeEach(() => {
  jest.useFakeTimers();
  focus.mockClear();
});
afterEach(() => jest.useRealTimers());

type Props = Partial<Parameters<typeof OverviewHeartPanel>[0]>;
const panel = (props: Props) => (
  <OverviewHeartPanel
    width={304}
    state="ready"
    metrics={{}}
    onRetry={() => true}
    {...props}
  />
);

/** Three settled empty rows; the workout read alone stays open past 10 s. */
async function retriedTimedOutWorkout() {
  const ui = await render(panel({}));
  await act(async () => jest.advanceTimersByTime(10_000));
  await fireEvent.press(screen.getByTestId(reload));
  expect(focusedTitles()).toEqual(['운동 심박수']);
  return ui;
}

describe('Q1: a row re-read that folds the panel', () => {
  test('an empty result folds and moves focus once more to the panel title', async () => {
    const ui = await retriedTimedOutWorkout();
    await ui.rerender(panel({ workout: empty }));
    expect(screen.getByText(t('overview.heartPanelEmpty'))).toBeOnTheScreen();
    expect(focusedTitles()).toEqual(['운동 심박수', '심박수']);
    // At most once per re-read: a later render moves nothing.
    await ui.rerender(panel({ workout: { status: 'emptyVisible' } }));
    expect(focus).toHaveBeenCalledTimes(2);
  });

  test('a failed result folds and moves focus to the panel title', async () => {
    const ui = await retriedTimedOutWorkout();
    await ui.rerender(panel({ state: 'failed' }));
    expect(screen.getByText(t('chart.state.error'))).toBeOnTheScreen();
    expect(focusedTitles()).toEqual(['운동 심박수', '심박수']);
    // The re-read's own result arrives while the panel stays folded: once.
    await ui.rerender(panel({ state: 'failed', workout: unavailable }));
    expect(focus).toHaveBeenCalledTimes(2);
  });

  test('a value result keeps the rows and focus on the row title', async () => {
    const ui = await retriedTimedOutWorkout();
    await ui.rerender(panel({ workout: value }));
    expect(screen.getByTestId('overview-heart-subrows')).toBeOnTheScreen();
    expect(focus).toHaveBeenCalledTimes(1);
  });

  test('a fold without a re-read moves no focus', async () => {
    const ui = await render(panel({}));
    await act(async () => jest.advanceTimersByTime(10_000));
    await ui.rerender(panel({ workout: empty }));
    expect(screen.getByText(t('overview.heartPanelEmpty'))).toBeOnTheScreen();
    expect(focus).not.toHaveBeenCalled();
  });
});

describe('Q3: a busy-bridge refusal offers the re-read', () => {
  test('a temporary refusal is one row alert with a button, recorded unavailable', async () => {
    const record = jest.fn(() => () => undefined);
    const sink = { record, selection: () => () => undefined };
    const onRetry = jest.fn(() => true);
    await render(
      <StartupOverviewViewReceipts.Provider value={sink}>
        {panel({
          metrics: { heartRate },
          workout: unavailable,
          workoutTransient: true,
          onRetry,
        })}
      </StartupOverviewViewReceipts.Provider>,
    );
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.getByRole('alert')).toHaveTextContent(transientText);
    expect(screen.getAllByTestId(reload)).toHaveLength(1);
    // The row names its own failure; no quiet panel line repeats it.
    expect(quietLines()).toHaveLength(0);
    expect(record).toHaveBeenCalledWith('workoutHeart', 'unavailable');
    await fireEvent.press(screen.getByTestId(reload));
    expect(onRetry).toHaveBeenCalledTimes(1);
    // The started read shows loading until a new result arrives.
    expect(screen.queryByTestId(reload)).toBeNull();
    expect(screen.queryByText(transientText)).toBeNull();
  });

  test('a permanent refusal is a status with no button', async () => {
    await render(panel({ metrics: { heartRate }, workout: unavailable }));
    expect(screen.getByText(refusedText)).toBeOnTheScreen();
    expect(screen.queryAllByRole('alert')).toHaveLength(0);
    expect(screen.queryByTestId(reload)).toBeNull();
  });

  test('a section failure with a temporary refusal adds no row alert or button', async () => {
    await render(
      panel({ state: 'failed', workout: unavailable, workoutTransient: true }),
    );
    expect(screen.queryAllByRole('alert')).toHaveLength(0);
    expect(screen.queryByTestId(reload)).toBeNull();
    expect(screen.queryByText(transientText)).toBeNull();
    expect(quietLines()).toHaveLength(1);
  });
});

describe('Q2: a partial failure names itself once', () => {
  test('a section failure beside a workout value shows marks and one quiet line', async () => {
    await render(panel({ state: 'failed', workout: value }));
    expect(quietLines()).toHaveLength(1);
    expect(screen.queryAllByRole('alert')).toHaveLength(0);
    expect(screen.queryByText(t('overview.metricError'))).toBeNull();
    expect(screen.getAllByText('—')).toHaveLength(3);
    expect(
      screen.getByLabelText(
        t('overview.heartPrimaryFailedLabel', {
          metric: t('overview.metricHeartRate'),
        }),
      ),
    ).toHaveTextContent('—');
    expect(
      screen.getAllByLabelText(t('overview.heartRowFailedLabel')),
    ).toHaveLength(2);
  });

  test('a standalone loading time-out folds to one quiet line', async () => {
    await render(panel({ state: 'loading', onRetry: undefined }));
    await act(async () => jest.advanceTimersByTime(10_000));
    expect(screen.queryByTestId('overview-heart-subrows')).toBeNull();
    expect(quietLines()).toHaveLength(1);
    expect(screen.queryAllByRole('alert')).toHaveLength(0);
  });
});
