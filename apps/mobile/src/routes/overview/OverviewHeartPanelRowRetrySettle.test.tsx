import { render, screen } from '@testing-library/react-native';
import { t } from '../../i18n';
import {
  heartRate,
  reload,
  refusedText,
  focus,
  unavailable,
  skeletonShown,
  panel,
} from './testSupport/overviewHeartPanelRetryFixture';

jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: () => false,
}));

beforeEach(() => focus.mockClear());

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

test('a section-owned retry can settle on another transient failure without a row alert', async () => {
  await render(
    panel({
      metrics: { heartRate },
      workout: unavailable,
      workoutTransient: true,
      sectionError: true,
    }),
  );
  expect(
    screen.getByTestId('overview-workout-heart-rate-result'),
  ).toHaveTextContent('—');
  expect(screen.queryByTestId(reload)).toBeNull();
  expect(screen.queryByText(t('chart.state.error'))).toBeNull();
  expect(screen.queryAllByRole('alert')).toHaveLength(0);
});
