import { fireEvent, render, screen } from '@testing-library/react-native';
import { t } from '../../i18n';
import {
  heartRate,
  reload,
  transientText,
  refusedText,
  focus,
  unavailable,
  focusedTitles,
  skeletonShown,
  panel,
} from './testSupport/overviewHeartPanelRetryFixture';

jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: () => false,
}));

beforeEach(() => {
  jest.useFakeTimers();
  focus.mockClear();
});
afterEach(() => jest.useRealTimers());

describe('Q3: a re-read of a busy refusal settles on its own result', () => {
  // A refused result is one shared constant, so the re-read's result is known
  // by its new read (heart snapshot). The producer publishes the chart ready
  // first; the workout read follows it.
  async function retriedBusyRefusal() {
    const busy = { metrics: { heartRate }, workout: unavailable };
    const first = {};
    const ui = await render(
      panel({ ...busy, workoutRead: first, workoutTransient: true }),
    );
    await fireEvent.press(screen.getByTestId(reload));
    await ui.rerender(
      panel({ ...busy, workoutRead: first, state: 'refreshing' }),
    );
    expect(screen.queryByTestId(reload)).toBeNull();
    // The chart is ready while the workout read still runs: the row keeps
    // reading, so no stale alert returns and no second tap is offered.
    await ui.rerender(
      panel({ ...busy, workoutRead: first, workoutTransient: true }),
    );
    expect(screen.queryByTestId(reload)).toBeNull();
    expect(screen.queryByText(transientText)).toBeNull();
    expect(screen.queryAllByRole('alert')).toHaveLength(0);
    // Later renders keep the same snapshot unless they name a new one.
    return { ui, busy: { ...busy, workoutRead: first } };
  }

  test('a re-read refused for good shows the status at once, then no stray focus', async () => {
    const { ui, busy } = await retriedBusyRefusal();
    const settled = { ...busy, workoutRead: {} };
    await ui.rerender(panel(settled));
    expect(screen.getByText(refusedText)).toBeOnTheScreen();
    expect(screen.queryByTestId(reload)).toBeNull();
    expect(screen.queryByText(t('healthRecords.loading'))).toBeNull();
    expect(screen.queryAllByRole('alert')).toHaveLength(0);
    // The re-read ended without a fold; a later fold is not its own.
    await ui.rerender(panel({ ...settled, state: 'failed' }));
    expect(focusedTitles()).toEqual(['운동 심박수']);
  });

  test('a re-read refused while busy again offers the button at once', async () => {
    const { ui, busy } = await retriedBusyRefusal();
    const settled = { ...busy, workoutRead: {}, workoutTransient: true };
    await ui.rerender(panel(settled));
    expect(screen.getByRole('alert')).toHaveTextContent(transientText);
    expect(screen.getAllByTestId(reload)).toHaveLength(1);
    // A later refresh with the same snapshot is not the settled re-read.
    await ui.rerender(panel({ ...settled, state: 'refreshing' }));
    expect(screen.getByText(transientText)).toBeOnTheScreen();
    await ui.rerender(panel({ ...settled, state: 'failed' }));
    expect(focusedTitles()).toEqual(['운동 심박수']);
  });

  test('a section read that ends without a workout result ends the re-read', async () => {
    const { ui, busy } = await retriedBusyRefusal();
    await ui.rerender(
      panel({ ...busy, state: 'stale', workoutTransient: true }),
    );
    expect(screen.getByText(transientText)).toBeOnTheScreen();
    expect(screen.getAllByTestId(reload)).toHaveLength(1);
    // The same snapshot stays. A later refresh and fold are independent.
    await ui.rerender(
      panel({ ...busy, state: 'refreshing', workoutTransient: true }),
    );
    expect(screen.getByText(transientText)).toBeOnTheScreen();
    expect(skeletonShown()).toBe(false);
    await ui.rerender(panel({ state: 'failed' }));
    expect(screen.queryByTestId('overview-heart-subrows')).toBeNull();
    expect(focusedTitles()).toEqual(['운동 심박수']);
  });

  test('a new read with the same refused result ends the re-read', async () => {
    const busy = { metrics: { heartRate }, workout: unavailable };
    const ui = await render(
      panel({ ...busy, workoutRead: {}, workoutTransient: true }),
    );
    await fireEvent.press(screen.getByTestId(reload));
    expect(screen.queryByTestId(reload)).toBeNull();
    await ui.rerender(panel({ ...busy, workoutRead: {} }));
    expect(screen.getByText(refusedText)).toBeOnTheScreen();
  });
});
