import { render, screen } from '@testing-library/react-native';
import { Animated, StyleSheet } from 'react-native';
import { NavigationMotionContext } from '../../navigation/NavigationMotionContext';
import { ClassificationProgressRing } from '../ClassificationProgressRing';

const arc = (prefix = 'classification-progress') =>
  screen.getByTestId(`${prefix}-arc`, { includeHiddenElements: true });
const bar = () => screen.getByRole('progressbar');

afterEach(() => jest.restoreAllMocks());

test('keeps the calendar classification look by default', async () => {
  await render(
    <ClassificationProgressRing classified={1} total={4} size={120} />,
  );
  expect(bar().props.accessibilityLabel).toBe('일정 분류 중');
  expect(bar().props.accessibilityValue).toEqual({ min: 0, max: 100, now: 25 });
  expect(arc().props.decoration).toMatchObject({
    kind: 'progressRing',
    fraction: 0.25,
    rounded: false,
  });
  expect(
    screen.queryByTestId('classification-progress-status-symbol'),
  ).toBeNull();
});

test('indeterminate shows a rotating quarter arc without a spoken value', async () => {
  const loop = jest.spyOn(Animated, 'loop');
  await render(
    <ClassificationProgressRing
      classified={0}
      total={1}
      size={120}
      mode="indeterminate"
      accessibilityLabel="메뉴 찾는 중"
      testIDPrefix="diet-analysis-progress"
    />,
  );
  expect(bar().props.accessibilityLabel).toBe('메뉴 찾는 중');
  expect(bar().props.accessibilityValue).toBeUndefined();
  expect(screen.getByTestId('diet-analysis-progress-number')).toHaveTextContent(
    '…',
  );
  expect(arc('diet-analysis-progress').props.decoration).toMatchObject({
    kind: 'progressRing',
    fraction: 0.25,
    rounded: true,
  });
  expect(loop).toHaveBeenCalledTimes(1);
});

test('Reduce Motion keeps the indeterminate arc still', async () => {
  const loop = jest.spyOn(Animated, 'loop');
  await render(
    <NavigationMotionContext.Provider value>
      <ClassificationProgressRing
        classified={0}
        total={1}
        size={120}
        mode="indeterminate"
      />
    </NavigationMotionContext.Provider>,
  );
  expect(loop).not.toHaveBeenCalled();
});

test('the warning tone draws amber and adds the symbol on large rings only', async () => {
  const view = await render(
    <ClassificationProgressRing classified={2} total={3} size={120} />,
  );
  const active = arc().props.inkColor;
  await view.rerender(
    <ClassificationProgressRing
      classified={2}
      total={3}
      size={120}
      tone="warning"
      showStatusSymbol
    />,
  );
  expect(arc().props.inkColor).not.toEqual(active);
  expect(
    screen.getByTestId('classification-progress-status-symbol'),
  ).toBeVisible();
  await view.rerender(
    <ClassificationProgressRing
      classified={2}
      total={3}
      size={60}
      tone="warning"
      showStatusSymbol
    />,
  );
  expect(
    screen.queryByTestId('classification-progress-status-symbol'),
  ).toBeNull();
  expect(StyleSheet.flatten(bar().props.style)).toMatchObject({
    width: 60,
    height: 60,
  });
});
