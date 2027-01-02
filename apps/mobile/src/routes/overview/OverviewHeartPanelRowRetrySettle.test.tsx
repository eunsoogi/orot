import '../../../test-support/mocks/unfocusedNavigator';
import { render, screen } from '@testing-library/react-native';
import {
  heartRate,
  reload,
  refusedText,
  focus,
  unavailable,
  skeletonShown,
  panel,
} from './testSupport/overviewHeartPanelRetryFixture';

// Exercise fast settlement independently of wall-clock host speed.
beforeEach(() => {
  jest.useFakeTimers();
  focus.mockClear();
});
afterEach(() => jest.useRealTimers());

test('while an exact section retry runs only the workout reading is pending', async () => {
  const ui = await render(
    panel({
      metrics: { heartRate },
      workout: unavailable,
      workoutPending: true,
    }),
  );
  expect(skeletonShown()).toBe(true);
  expect(screen.queryByTestId(reload)).toBeNull();
  expect(
    screen.getByTestId('overview-fixture-ordinary-heart-value'),
  ).toBeVisible();
  expect(screen.queryByText(refusedText)).toBeNull();
  await ui.rerender(panel({ metrics: { heartRate }, workout: unavailable }));
  expect(screen.getByText(refusedText)).toBeOnTheScreen();
  expect(screen.queryAllByRole('alert')).toHaveLength(0);
  expect(focus).not.toHaveBeenCalled();
});
