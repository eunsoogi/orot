import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import { OverviewHeartPanel } from './OverviewHeartPanel';
import { createMetric } from './overviewMetricLayoutFixtures';

jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: () => false,
}));

const heartRate = createMetric('heartRate');
const reload = 'overview-metric-workoutHeartRate-retry';
const focus = jest
  .spyOn(AccessibilityInfo, 'sendAccessibilityEvent')
  .mockImplementation(() => undefined);

beforeEach(() => {
  jest.useFakeTimers();
  focus.mockClear();
});
afterEach(() => jest.useRealTimers());

async function timedOutWorkoutRow(onRetry: () => boolean | void) {
  await render(
    <OverviewHeartPanel
      width={304}
      state="ready"
      metrics={{ heartRate }}
      onRetry={onRetry}
    />,
  );
  // The section settled; the workout read alone stays open past 10 000 ms.
  await act(async () => jest.advanceTimersByTime(10_000));
  expect(screen.getByTestId(reload)).toBeOnTheScreen();
}

test('a started row re-read moves focus to the row title, not off screen', async () => {
  await timedOutWorkoutRow(() => true);
  expect(focus).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByTestId(reload));
  // The pressed button is gone; VoiceOver lands on the row it re-reads.
  expect(screen.queryByTestId(reload)).toBeNull();
  expect(focus).toHaveBeenCalledTimes(1);
  const [target, event] = focus.mock.calls[0]!;
  expect(event).toBe('focus');
  // The Jest Text mock is a class instance; its children name the row title.
  expect(
    (target as unknown as { props: { children: unknown } }).props.children,
  ).toBe('운동 심박수');
});

test('an ignored row tap keeps its button and moves no focus', async () => {
  await timedOutWorkoutRow(() => false);
  await fireEvent.press(screen.getByTestId(reload));
  expect(screen.getByTestId(reload)).toBeOnTheScreen();
  expect(focus).not.toHaveBeenCalled();
});
