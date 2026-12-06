import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import {
  AccessibilityInfo,
  AppState,
  type AppStateStatus,
  Dimensions,
  Keyboard,
  type KeyboardEvent,
  StyleSheet,
  Text,
} from 'react-native';
import { createNavigationController } from '../navigationController';
import { NavigationRouteAdapter } from '../NavigationRouteAdapter';
import { dockedKeyboardPadding } from '../useDockedKeyboardPadding';

jest.mock('react-native-safe-area-context', () => {
  const React = require('react') as typeof import('react');
  return {
    SafeAreaInsetsContext: React.createContext({
      top: 0,
      left: 0,
      right: 0,
      bottom: 34,
    }),
    useSafeAreaInsets: () => ({ top: 0, left: 0, right: 0, bottom: 34 }),
    SafeAreaProvider: ({ children }: { children?: ReactNode }) =>
      React.createElement(React.Fragment, null, children),
    SafeAreaView: ({
      children,
      style,
    }: {
      children?: ReactNode;
      style?: import('react-native').StyleProp<
        import('react-native').ViewStyle
      >;
    }) => {
      const { View: NativeView } =
        require('react-native') as typeof import('react-native');
      return React.createElement(NativeView, { style }, children);
    },
  };
});

/**
 * The navigation root wraps every route. On a return from the app switcher
 * React Native can report a keyboard frame converted into a key window that
 * does not exist yet, which arrives as all zeros. The root must not pad every
 * route out of view (the black screen on return), and a padding from before
 * the switcher must not outlive the return. Synthetic keyboard events only.
 */
type Listener = (event: KeyboardEvent) => void;
const keyboardListeners = new Map<string, Set<Listener>>();
const appStateListeners = new Set<(state: AppStateStatus) => void>();
let keyboardVisible = false;
let keyboardMetrics: KeyboardEvent['endCoordinates'] | undefined;

const windowHeight = Dimensions.get('window').height;
const windowWidth = Dimensions.get('window').width;
const keyboardHeight = 300;
const dockedFrame = {
  screenX: 0,
  screenY: windowHeight - keyboardHeight,
  width: windowWidth,
  height: keyboardHeight,
};
const emptyFrame = { screenX: 0, screenY: 0, width: 0, height: 0 };

function keyboardEvent(
  endCoordinates: KeyboardEvent['endCoordinates'],
  isEventFromThisApp = true,
): KeyboardEvent {
  return {
    duration: 250,
    easing: 'keyboard',
    endCoordinates,
    startCoordinates: endCoordinates,
    isEventFromThisApp,
  } as KeyboardEvent;
}

async function emitKeyboard(name: string, event: KeyboardEvent) {
  if (name.endsWith('Show')) {
    keyboardVisible = name === 'keyboardDidShow' || keyboardVisible;
    keyboardMetrics = event.endCoordinates;
  } else {
    keyboardVisible = false;
    keyboardMetrics = undefined;
  }
  await act(async () => {
    keyboardListeners.get(name)?.forEach(listener => listener(event));
    await Promise.resolve();
  });
}

async function moveAppState(...states: AppStateStatus[]) {
  for (const state of states) {
    await act(async () => {
      (AppState as { currentState: AppStateStatus }).currentState = state;
      appStateListeners.forEach(listener => listener(state));
      await Promise.resolve();
    });
  }
}

function rootPadding() {
  const style = StyleSheet.flatten(
    screen.getByTestId('navigation-keyboard-avoiding-root').props.style,
  );
  return style.paddingBottom ?? 0;
}

async function renderRoot() {
  const controller = createNavigationController<'home' | 'editor'>('home');
  await render(
    <NavigationRouteAdapter controller={controller}>
      {({ route }) => <Text>{route.name}</Text>}
    </NavigationRouteAdapter>,
  );
  await act(async () => {
    fireEvent(
      screen.getByTestId('navigation-keyboard-avoiding-root'),
      'layout',
      {
        persist: () => {},
        nativeEvent: {
          layout: { x: 0, y: 0, width: windowWidth, height: windowHeight },
        },
      },
    );
    await Promise.resolve();
  });
}

describe('navigation root keyboard clearance across an app switcher return', () => {
  beforeEach(() => {
    keyboardListeners.clear();
    appStateListeners.clear();
    keyboardVisible = false;
    keyboardMetrics = undefined;
    (AppState as { currentState: AppStateStatus }).currentState = 'active';
    jest
      .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
      .mockResolvedValue(true);
    jest
      .spyOn(AccessibilityInfo, 'prefersCrossFadeTransitions')
      .mockResolvedValue(false);
    jest
      .spyOn(Keyboard, 'addListener')
      .mockImplementation((name: string, listener: unknown) => {
        const set = keyboardListeners.get(name) ?? new Set<Listener>();
        set.add(listener as Listener);
        keyboardListeners.set(name, set);
        return { remove: () => set.delete(listener as Listener) } as never;
      });
    jest.spyOn(Keyboard, 'isVisible').mockImplementation(() => keyboardVisible);
    jest.spyOn(Keyboard, 'metrics').mockImplementation(() => keyboardMetrics);
    jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((type: string, listener: unknown) => {
        if (type !== 'change') return { remove: () => {} } as never;
        const handler = listener as (state: AppStateStatus) => void;
        appStateListeners.add(handler);
        return { remove: () => appStateListeners.delete(handler) } as never;
      });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('keeps every route on screen when the return reports an empty keyboard frame', async () => {
    await renderRoot();
    await moveAppState('inactive', 'background');
    await emitKeyboard('keyboardWillShow', keyboardEvent(emptyFrame));
    await moveAppState('active');

    expect(rootPadding()).toBe(0);
    expect(screen.getByText('home')).toBeVisible();
  });

  it('repairs a rejected return frame from the following did-show frame', async () => {
    await renderRoot();
    await emitKeyboard('keyboardWillShow', keyboardEvent(emptyFrame));
    expect(rootPadding()).toBe(0);

    await emitKeyboard('keyboardDidShow', keyboardEvent(dockedFrame));
    expect(rootPadding()).toBe(keyboardHeight);
  });

  it('ignores another app keyboard while the switcher is open', async () => {
    await renderRoot();
    await moveAppState('inactive');
    await emitKeyboard(
      'keyboardWillShow',
      keyboardEvent(
        { ...dockedFrame, screenY: 40, height: windowHeight - 40 },
        false,
      ),
    );
    await moveAppState('active');

    expect(rootPadding()).toBe(0);
  });

  it('clears a keyboard padding from before the switcher when no keyboard remains on return', async () => {
    await renderRoot();
    await emitKeyboard('keyboardDidShow', keyboardEvent(dockedFrame));
    expect(rootPadding()).toBe(keyboardHeight);

    // The keyboard went away while the app was not active; its hide event
    // never reached the root.
    await moveAppState('inactive', 'background');
    keyboardVisible = false;
    keyboardMetrics = undefined;
    await moveAppState('active');

    expect(rootPadding()).toBe(0);
  });

  it('leaves the screen unchanged while the switcher is open', async () => {
    await renderRoot();
    await emitKeyboard('keyboardDidShow', keyboardEvent(dockedFrame));
    await moveAppState('inactive');

    expect(rootPadding()).toBe(keyboardHeight);
  });

  it('still clears an ordinary docked keyboard and releases it on hide', async () => {
    await renderRoot();
    await emitKeyboard('keyboardWillShow', keyboardEvent(dockedFrame));
    expect(rootPadding()).toBe(keyboardHeight);

    await emitKeyboard('keyboardWillHide', keyboardEvent(emptyFrame));
    expect(rootPadding()).toBe(0);
  });
});

describe('docked keyboard padding', () => {
  it('pads only for a docked keyboard and never by more than its height', () => {
    const frame = { screenX: 0, screenY: 500, width: 390, height: 300 };
    const pad = (keyboard: typeof frame, height = 800) =>
      dockedKeyboardPadding({ y: 0, height }, keyboard, 800);
    expect(pad(frame)).toBe(300);
    expect(pad(emptyFrame)).toBe(0);
    // Not docked to the bottom edge: floating or converted into another window.
    expect(pad({ ...frame, screenY: 100 })).toBe(0);
    expect(pad(frame, 1200)).toBe(300);
  });
});
