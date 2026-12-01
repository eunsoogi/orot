import { fireEvent, render, screen } from '@testing-library/react-native';
import { Animated, AppState, Pressable, Text, View } from 'react-native';
import { NavigationContentTransition } from '../NavigationContentTransition';

test('the first committed root selection owns touch and AX while its fade is held', async () => {
  const prior = AppState.currentState;
  AppState.currentState = 'active';
  const animations: { target: number; started: boolean }[] = [];
  const assign = jest.spyOn(Animated.Value.prototype, 'setValue');
  const timing = jest
    .spyOn(Animated, 'timing')
    .mockImplementation((_value, config) => {
      const motion = { target: config.toValue as number, started: false };
      animations.push(motion);
      return {
        start: () => {
          motion.started = true;
        },
        stop: jest.fn(),
        reset: jest.fn(),
      };
    });
  const leave = jest.fn();
  const enter = jest.fn();
  const selected = (tab: 'records' | 'overview') => (
    <NavigationContentTransition transitionKey={tab}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={tab}
        onPress={tab === 'records' ? leave : enter}
      >
        <Text>{tab}</Text>
      </Pressable>
    </NavigationContentTransition>
  );
  const view = await render(selected('records'));
  try {
    await view.rerender(selected('overview'));
    const root = screen.getByTestId('navigation-content-transition');
    expect(root.props.pointerEvents).not.toBe('none');
    expect(
      screen.queryByRole('button', {
        name: 'records',
        includeHiddenElements: true,
      }),
    ).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'overview' }));
    expect(enter).toHaveBeenCalledTimes(1);
    expect(leave).not.toHaveBeenCalled();
    expect(root).toHaveStyle({ opacity: 1 });
    const veil = screen.getByTestId('navigation-fade-veil', {
      includeHiddenElements: true,
    });
    expect(veil.props.pointerEvents).toBe('none');
    expect(veil.props.accessibilityElementsHidden).toBe(true);
    expect(animations).toEqual([{ target: 0, started: true }]);
    const peaks = assign.mock.calls.flatMap(([value]) =>
      value > 0 ? [value] : [],
    );
    expect(peaks.length).toBeGreaterThan(0);
    expect(Math.max(...peaks)).toBeLessThan(1);
  } finally {
    await view.unmount();
    timing.mockRestore();
    assign.mockRestore();
    AppState.currentState = prior;
  }
});

test('a decorative transition cannot expose a separately hidden protected owner', async () => {
  const scene = (hidden: boolean) => (
    <View
      accessibilityElementsHidden={hidden}
      importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'}
      pointerEvents={hidden ? 'none' : 'auto'}
    >
      <NavigationContentTransition transitionKey="overview">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="protected citation"
        >
          <Text>Protected citation</Text>
        </Pressable>
      </NavigationContentTransition>
    </View>
  );
  const view = await render(scene(false));
  expect(
    screen.getByRole('button', { name: 'protected citation' }),
  ).toBeVisible();
  await view.rerender(scene(true));
  expect(
    screen.queryByRole('button', { name: 'protected citation' }),
  ).toBeNull();
  expect(
    screen.getByRole('button', {
      name: 'protected citation',
      includeHiddenElements: true,
    }),
  ).not.toBeVisible();
});
