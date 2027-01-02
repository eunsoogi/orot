import { act, render, screen } from '@testing-library/react-native';
import { Animated, StyleSheet, Text } from 'react-native';
import { NavigationContentTransition } from '../NavigationContentTransition';
import { NavigationMotionContext } from '../NavigationMotionContext';

type AnimationResult = { readonly finished: boolean };
type PendingAnimation = {
  readonly value: Animated.Value;
  readonly toValue: number;
  readonly duration: number | undefined;
  readonly complete: (result: AnimationResult) => void;
  readonly stop: jest.Mock;
};

const pendingAnimations: PendingAnimation[] = [];

beforeEach(() => {
  pendingAnimations.length = 0;
  jest.spyOn(Animated, 'timing').mockImplementation((value, config) => {
    const stop = jest.fn();
    return {
      start: (callback?: (result: AnimationResult) => void) => {
        pendingAnimations.push({
          value: value as Animated.Value,
          toValue: config.toValue as number,
          duration: config.duration,
          complete: callback ?? (() => undefined),
          stop,
        });
      },
      stop,
      reset: jest.fn(),
    } as unknown as Animated.CompositeAnimation;
  });
});

afterEach(() => {
  jest.restoreAllMocks();
});

function transition(key: string, label: string, reduceMotion = false) {
  return (
    <NavigationMotionContext.Provider value={reduceMotion}>
      <NavigationContentTransition transitionKey={key}>
        <Text>{label}</Text>
      </NavigationContentTransition>
    </NavigationMotionContext.Provider>
  );
}

const rootID = 'navigation-content-transition';
const hidden = { includeHiddenElements: true };

function opacity() {
  const veil = screen.getByTestId('navigation-fade-veil', hidden);
  return StyleSheet.flatten(veil.props.style).opacity;
}

test('keeps only the latest root tab during rapid and reversed fading', async () => {
  const view = await render(transition('home', 'Home'));
  await view.rerender(transition('records', 'Records'));
  const obsolete = pendingAnimations[0]!;
  expect(screen.getByText('Records')).toBeVisible();
  await view.rerender(transition('home', 'Home'));
  expect(obsolete.stop).toHaveBeenCalledTimes(1);
  expect(pendingAnimations).toHaveLength(2);
  expect(screen.getByText('Home')).toBeVisible();
  expect(screen.queryByText('Records', hidden)).toBeNull();
  const current = opacity();
  expect(current).toBeGreaterThan(0);
  await act(() => obsolete.complete({ finished: true }));
  expect(opacity()).toBe(current);
  expect(screen.getByText('Home')).toBeVisible();
  await act(() => pendingAnimations[1]!.complete({ finished: true }));
  expect(opacity()).toBe(0);
});

test('updates the live tab without restarting its tint or reviving old props', async () => {
  const view = await render(transition('home', 'Home loading'));
  await view.rerender(transition('records', 'Records loading'));
  expect(screen.queryByText('Home loading', hidden)).toBeNull();
  await view.rerender(transition('records', 'Records ready'));
  expect(screen.getByText('Records ready')).toBeVisible();
  expect(screen.queryByText('Records loading', hidden)).toBeNull();
  expect(pendingAnimations).toHaveLength(1);
  expect(opacity()).toBeGreaterThan(0);
});

test('switches immediately without motion when Reduce Motion is enabled', async () => {
  const view = await render(transition('home', 'Home', true));
  await view.rerender(transition('records', 'Records', true));
  expect(screen.queryByText('Home', hidden)).toBeNull();
  expect(screen.getByText('Records')).toBeVisible();
  expect(opacity()).toBe(0);
  expect(Animated.timing).not.toHaveBeenCalled();
});

test('turning on Reduce Motion retires the current fade and ignores its completion', async () => {
  const view = await render(transition('home', 'Home'));
  await view.rerender(transition('records', 'Records'));
  const active = pendingAnimations[0]!;
  await view.rerender(
    transition('records', 'Records with Reduce Motion', true),
  );
  expect(active.stop).toHaveBeenCalledTimes(1);
  expect(opacity()).toBe(0);
  await act(() => active.complete({ finished: true }));
  expect(screen.getByText('Records with Reduce Motion')).toBeVisible();
  expect(opacity()).toBe(0);
  await view.rerender(transition('records', 'Records', false));
  expect(pendingAnimations).toHaveLength(1);
});

test('uses only a bounded sibling tint and never translates or dims a glass ancestor', async () => {
  const view = await render(transition('home', 'Home'));
  await view.rerender(transition('records', 'Records'));
  const root = screen.getByTestId(rootID);
  expect(root).toHaveStyle({ opacity: 1 });
  expect(StyleSheet.flatten(root.props.style).transform).toBeUndefined();
  const veil = screen.getByTestId('navigation-fade-veil', hidden);
  expect(veil.props.pointerEvents).toBe('none');
  expect(veil.props.accessibilityElementsHidden).toBe(true);
  // Strong enough to notice, never strong enough to hide the incoming tab.
  expect(opacity()).toBe(0.5);
  expect(pendingAnimations).toHaveLength(1);
  expect(pendingAnimations[0]).toMatchObject({ toValue: 0, duration: 240 });
});

test('an interrupted native fade clears only the decorative tint', async () => {
  const view = await render(transition('home', 'Home'));
  await view.rerender(transition('records', 'Records'));
  const records = screen.getByText('Records');
  await act(() => pendingAnimations[0]!.complete({ finished: false }));
  expect(screen.getByText('Records')).toBe(records);
  expect(opacity()).toBe(0);
  expect(screen.getByTestId(rootID).props.pointerEvents).not.toBe('none');
});

test('invalidates before a synchronous stopped callback and preserves the latest tab', async () => {
  const view = await render(transition('home', 'Home'));
  await view.rerender(transition('records', 'Records'));
  const stale = pendingAnimations[0]!;
  stale.stop.mockImplementationOnce(() => stale.complete({ finished: false }));
  await view.rerender(transition('schedule', 'Schedule'));
  expect(stale.stop).toHaveBeenCalledTimes(1);
  expect(pendingAnimations).toHaveLength(2);
  expect(screen.getByText('Schedule')).toBeVisible();
  expect(screen.queryByText(/^(Records|Home)$/, hidden)).toBeNull();
  expect(opacity()).toBeGreaterThan(0);
  await act(() => stale.complete({ finished: true }));
  expect(opacity()).toBeGreaterThan(0);
});
