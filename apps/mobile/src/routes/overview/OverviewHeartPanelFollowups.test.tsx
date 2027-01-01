import '../../../test-support/mocks/unfocusedNavigator';
import { act, render, screen } from '@testing-library/react-native';
import { StartupOverviewViewReceipts } from '../../appEntry/StartupOverviewViewReceipts';
import { t } from '../../i18n';
import {
  heartRate,
  reload,
  refusedText,
  focus,
  unavailable,
  empty,
  value,
  quietLines,
  panel,
} from './testSupport/overviewHeartPanelRetryFixture';

beforeEach(() => {
  jest.useFakeTimers();
  focus.mockClear();
});
afterEach(() => jest.useRealTimers());

/** Three settled empty rows; the workout read alone stays open past 10 s. */
async function retriedTimedOutWorkout() {
  const ui = await render(panel({}));
  await act(async () => jest.advanceTimersByTime(10_000));
  expect(screen.queryByTestId(reload)).toBeNull();
  return ui;
}

describe('Q1: a row re-read that folds the panel', () => {
  test('an empty result folds and preserves section-owned focus', async () => {
    const ui = await retriedTimedOutWorkout();
    await ui.rerender(panel({ workout: empty }));
    expect(
      screen.getByTestId('overview-heart-empty-readings'),
    ).toBeOnTheScreen();
    expect(focus).not.toHaveBeenCalled();
    // At most once per re-read: a later render moves nothing.
    await ui.rerender(panel({ workout: { status: 'emptyVisible' } }));
    expect(focus).not.toHaveBeenCalled();
  });

  test('a failed result folds and moves focus to the panel title', async () => {
    const ui = await retriedTimedOutWorkout();
    await ui.rerender(panel({ state: 'failed' }));
    expect(screen.getByText(t('chart.state.error'))).toBeOnTheScreen();
    expect(focus).not.toHaveBeenCalled();
    // The re-read's own result arrives while the panel stays folded: once.
    await ui.rerender(panel({ state: 'failed', workout: unavailable }));
    expect(focus).not.toHaveBeenCalled();
  });

  test('a value result keeps the rows without moving section-owned focus', async () => {
    const ui = await retriedTimedOutWorkout();
    await ui.rerender(panel({ workout: value }));
    expect(screen.getByTestId('overview-heart-subrows')).toBeOnTheScreen();
    expect(focus).not.toHaveBeenCalled();
  });

  test('a fold without a re-read moves no focus', async () => {
    const ui = await render(panel({}));
    await act(async () => jest.advanceTimersByTime(10_000));
    await ui.rerender(panel({ workout: empty }));
    expect(
      screen.getByTestId('overview-heart-empty-readings'),
    ).toBeOnTheScreen();
    expect(focus).not.toHaveBeenCalled();
  });
});

describe('Q3: a busy-bridge refusal offers the re-read', () => {
  test('a temporary refusal leaves retry and focus at the section and records unavailable', async () => {
    const record = jest.fn(() => () => undefined);
    const sink = { record, selection: () => () => undefined };
    await render(
      <StartupOverviewViewReceipts.Provider value={sink}>
        {panel({
          metrics: { heartRate },
          workout: unavailable,
          workoutTransient: true,
          sectionError: true,
        })}
      </StartupOverviewViewReceipts.Provider>,
    );
    expect(screen.queryAllByRole('alert')).toHaveLength(0);
    expect(screen.queryByTestId(reload)).toBeNull();
    expect(quietLines()).toHaveLength(0);
    expect(
      screen.getByTestId('overview-workout-heart-rate-result'),
    ).toHaveTextContent('—');
    expect(record).toHaveBeenCalledWith('workoutHeart', 'unavailable');
    expect(focus).not.toHaveBeenCalled();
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
    await render(panel({ state: 'loading' }));
    await act(async () => jest.advanceTimersByTime(10_000));
    expect(screen.queryByTestId('overview-heart-subrows')).toBeNull();
    expect(quietLines()).toHaveLength(1);
    expect(screen.queryAllByRole('alert')).toHaveLength(0);
  });
});
