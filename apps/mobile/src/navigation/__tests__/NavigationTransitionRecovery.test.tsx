import { useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Animated, AppState, Dimensions, Text, TextInput } from 'react-native';
import { NavigationContentTransition } from '../NavigationContentTransition';

type Completion = (result: { finished: boolean }) => void;
const motions: { value: Animated.Value; complete: Completion }[] = [];
let foreground: () => void;
let departure: (state: 'inactive' | 'background') => void;
let resize: () => void;
const removals: jest.Mock[] = [];

beforeEach(() => {
  motions.length = 0;
  removals.length = 0;
  jest.spyOn(Animated, 'timing').mockImplementation((value, _config) => ({
    start: callback =>
      motions.push({
        value: value as Animated.Value,
        complete: callback ?? (() => undefined),
      }),
    stop: jest.fn(),
    reset: jest.fn(),
  }));
  jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((_event, callback) => {
      foreground = () => callback('active');
      departure = state => callback(state);
      const remove = jest.fn();
      removals.push(remove);
      return { remove };
    });
  jest
    .spyOn(Dimensions, 'addEventListener')
    .mockImplementation((_event, callback) => {
      resize = () =>
        callback({
          window: { width: 400, height: 700, scale: 3, fontScale: 1 },
          screen: { width: 900, height: 700, scale: 3, fontScale: 1 },
        });
      const remove = jest.fn();
      removals.push(remove);
      return { remove };
    });
});
afterEach(() => jest.restoreAllMocks());

function Draft() {
  const [text, setText] = useState('synthetic saved draft');
  return (
    <TextInput testID="retained-draft" value={text} onChangeText={setText} />
  );
}
function view(key: string) {
  return (
    <NavigationContentTransition transitionKey={key}>
      {key === 'conversation' ? <Draft /> : <Text>{key}</Text>}
    </NavigationContentTransition>
  );
}
function expectUnlocked() {
  const root = screen.getByTestId('navigation-content-transition');
  expect(root.props.pointerEvents).not.toBe('none');
  expect(root.props.accessibilityElementsHidden).not.toBe(true);
}

// Reflow or foreground settles presentation without changing view ownership.
test.each(['resize', 'foreground'] as const)(
  '%s clears the tint and preserves the edited draft without a native completion',
  async event => {
    const rendered = await render(view('records'));
    await rendered.rerender(view('conversation'));
    const motion = motions[0]!;
    let veil = 0.12;
    const listener = motion.value.addListener(update => {
      veil = update.value;
    });
    await act(() => motion.value.setValue(veil));
    const input = screen.getByTestId('retained-draft');
    await fireEvent.changeText(input, 'edited synthetic draft');
    await act(() => (event === 'resize' ? resize() : foreground()));
    expectUnlocked();
    expect(veil).toBe(0);
    expect(screen.getByTestId('retained-draft')).toBe(input);
    expect(input.props.value).toBe('edited synthetic draft');
    await rendered.rerender(view('settings'));
    const successor = veil;
    expect(successor).toBeGreaterThan(0);
    await act(() => motion.complete({ finished: true }));
    expect(veil).toBe(successor);
    expect(screen.getByText('settings')).toBeVisible();
    motion.value.removeListener(listener);
    await rendered.unmount();
    expect(removals.every(remove => remove.mock.calls.length === 1)).toBe(true);
  },
);

test('repeated resize and resume without navigation do not remount the current draft', async () => {
  await render(view('conversation'));
  const input = screen.getByTestId('retained-draft');
  await fireEvent.changeText(input, 'keep this unsent draft');
  await act(() => {
    resize();
    foreground();
    resize();
    foreground();
  });
  expect(screen.getByTestId('retained-draft')).toBe(input);
  expect(input.props.value).toBe('keep this unsent draft');
  expectUnlocked();
  expect(motions).toHaveLength(0);
});

test.each(['inactive', 'background'] as const)(
  'commits a selected route without starting a fade during %s',
  async phase => {
    const original = AppState.currentState;
    AppState.currentState = 'active';
    try {
      const rendered = await render(view('records'));
      AppState.currentState = phase;
      await rendered.rerender(view('conversation'));
      AppState.currentState = 'active';
      // No completion or resumed JS callback is needed for this first state.
      expectUnlocked();
      expect(motions).toHaveLength(0);
      expect(screen.getByTestId('retained-draft')).toBeVisible();
      await rendered.unmount();
    } finally {
      AppState.currentState = original;
    }
  },
);

test.each(['inactive', 'background'] as const)(
  '%s cancels the partial tint even without an active callback on return',
  async phase => {
    const original = AppState.currentState;
    AppState.currentState = 'active';
    try {
      const rendered = await render(view('records'));
      await rendered.rerender(view('conversation'));
      const active = motions[0]!;
      const draft = screen.getByTestId('retained-draft');
      await fireEvent.changeText(draft, 'preserve the edited draft');
      let opacity = 0.12;
      const listener = active.value.addListener(update => {
        opacity = update.value;
      });
      await act(() => active.value.setValue(opacity));
      AppState.currentState = phase;
      await act(() => departure(phase));
      AppState.currentState = 'active';
      expectUnlocked();
      expect(opacity).toBe(0);
      expect(screen.getByTestId('retained-draft')).toBe(draft);
      expect(draft.props.value).toBe('preserve the edited draft');
      await act(() => active.complete({ finished: true }));
      expect(opacity).toBe(0);
      expect(motions).toHaveLength(1);
      active.value.removeListener(listener);
      await rendered.unmount();
    } finally {
      AppState.currentState = original;
    }
  },
);
