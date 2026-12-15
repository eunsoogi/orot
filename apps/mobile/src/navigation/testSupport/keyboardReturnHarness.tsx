import { act, fireEvent, render, screen } from '@testing-library/react-native';
import {
  AccessibilityInfo,
  AppState,
  type AppStateStatus,
  Dimensions,
  Keyboard,
  type KeyboardEvent,
  StyleSheet,
  Text,
  TextInput,
} from 'react-native';
import { createNavigationController } from '../navigationController';
import { NavigationRouteAdapter } from '../NavigationRouteAdapter';
import { missedKeyboardHideGraceMs } from '../useDockedKeyboardPadding';

/** Synthetic keyboard and AppState delivery for the navigation root. The
 * keyboard cache mirrors React Native's global one, which records every
 * app's events, so tests can prove the root never trusts it. */
type Listener = (event: KeyboardEvent) => void;
const keyboardListeners = new Map<string, Set<Listener>>();
const appStateListeners = new Set<(state: AppStateStatus) => void>();
let keyboardVisible = false;
let keyboardMetrics: KeyboardEvent['endCoordinates'] | undefined;
let inputFocused = true;

/** Whether one of this app's inputs has focus (the composer by default). */
export function setInputFocused(focused: boolean) {
  inputFocused = focused;
}

export const windowHeight = Dimensions.get('window').height;
const windowWidth = Dimensions.get('window').width;
export const keyboardHeight = 300;
export const dockedFrame = {
  screenX: 0,
  screenY: windowHeight - keyboardHeight,
  width: windowWidth,
  height: keyboardHeight,
};
export const emptyFrame = { screenX: 0, screenY: 0, width: 0, height: 0 };

export function keyboardEvent(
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

export async function emitKeyboard(name: string, event: KeyboardEvent) {
  // Like React Native's Keyboard module: only did-show and did-hide update
  // the global cache, for this app's and other apps' keyboards alike.
  if (name === 'keyboardDidShow') {
    keyboardVisible = true;
    keyboardMetrics = event.endCoordinates;
  } else if (name === 'keyboardDidHide') {
    keyboardVisible = false;
    keyboardMetrics = undefined;
  }
  await act(async () => {
    keyboardListeners.get(name)?.forEach(listener => listener(event));
    await Promise.resolve();
  });
}

export async function moveAppState(...states: AppStateStatus[]) {
  for (const state of states) {
    await act(async () => {
      (AppState as { currentState: AppStateStatus }).currentState = state;
      appStateListeners.forEach(listener => listener(state));
      await Promise.resolve();
    });
  }
}

export function rootPadding() {
  const style = StyleSheet.flatten(
    screen.getByTestId('navigation-keyboard-avoiding-root').props.style,
  );
  return style.paddingBottom ?? 0;
}

/** `withBar` pushes a route so the shared action bar (Back) is mounted. */
export async function renderRoot(withBar = false) {
  const controller = createNavigationController<'home' | 'editor'>('home');
  if (withBar) controller.push('editor');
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

export async function waitForMissedHideGrace() {
  await act(
    () =>
      new Promise(resolve =>
        setTimeout(resolve, missedKeyboardHideGraceMs + 50),
      ),
  );
}

/** Seed React Native's global keyboard cache, as another app's event would. */
export function seedGlobalKeyboardCache(visible: boolean) {
  keyboardVisible = visible;
  keyboardMetrics = visible ? dockedFrame : undefined;
}

export function installKeyboardReturnHarness() {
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
  inputFocused = true;
  jest
    .spyOn(TextInput.State, 'currentlyFocusedInput')
    .mockImplementation(() => (inputFocused ? ({} as never) : undefined));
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
}
