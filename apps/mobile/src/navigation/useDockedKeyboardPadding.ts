import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AppState,
  Dimensions,
  Keyboard,
  LayoutAnimation,
  type KeyboardEvent,
  type KeyboardMetrics,
  type LayoutChangeEvent,
  type LayoutRectangle,
} from 'react-native';

/**
 * Bottom padding that keeps content above a docked software keyboard.
 *
 * This replaces React Native's stock `KeyboardAvoidingView` padding for
 * full-screen hosts. The stock view trusts every `keyboardWillShow` frame.
 * React Native converts that frame into its current key window, and while the
 * scene is returning from the app switcher or the background there may be no
 * key window yet, so the frame arrives as all zeros. The stock view then pads
 * by the whole host height, pushes every route out of view, and leaves only the
 * black dark-mode canvas until another keyboard event arrives, which may never
 * happen.
 *
 * Only a frame from this app that is docked to the bottom of the window and has
 * a real size can add padding, and the padding never exceeds the keyboard's own
 * height. A rejected frame means no docked keyboard. Returning to the active
 * state reconciles with the keyboard React Native currently reports, so a stale
 * padding never outlives the return. Leaving the foreground changes nothing,
 * so the app switcher still shows the real screen.
 */
export function dockedKeyboardPadding(
  host: Pick<LayoutRectangle, 'y' | 'height'> | null,
  keyboard: KeyboardMetrics | null | undefined,
  windowHeight: number,
): number {
  if (!host || !keyboard) return 0;
  const { screenY, height, width } = keyboard;
  if (
    ![screenY, height, width, windowHeight].every(Number.isFinite) ||
    height <= 0 ||
    width <= 0 ||
    screenY <= 0 ||
    // A docked keyboard ends at the window's bottom edge. Floating, split and
    // undocked keyboards report a hide instead, and a frame converted into a
    // missing or different window does not end there.
    Math.abs(screenY + height - windowHeight) > 1
  )
    return 0;
  return Math.min(height, Math.max(0, host.y + host.height - screenY));
}

/** A notification from another app's keyboard never changes this host. */
function isForeignKeyboard(event: KeyboardEvent | null | undefined) {
  return (
    event != null &&
    (event as { isEventFromThisApp?: boolean }).isEventFromThisApp === false
  );
}

export function useDockedKeyboardPadding(enabled = true) {
  const [padding, setPadding] = useState(0);
  const host = useRef<LayoutRectangle | null>(null);
  const keyboard = useRef<KeyboardMetrics | null>(null);
  const apply = useCallback((event?: KeyboardEvent | null) => {
    const next = dockedKeyboardPadding(
      host.current,
      keyboard.current,
      Dimensions.get('window').height,
    );
    setPadding(previous => {
      if (previous === next) return previous;
      if (event?.duration) {
        const duration = Math.max(10, event.duration);
        LayoutAnimation.configureNext({
          duration,
          update: {
            duration,
            type:
              (event.easing && LayoutAnimation.Types[event.easing]) ||
              LayoutAnimation.Types.keyboard,
          },
        });
      }
      return next;
    });
  }, []);

  useEffect(() => {
    if (!enabled) {
      keyboard.current = null;
      setPadding(0);
      return;
    }
    keyboard.current = Keyboard.isVisible()
      ? (Keyboard.metrics() ?? null)
      : null;
    apply();
    const shown = (event: KeyboardEvent) => {
      if (isForeignKeyboard(event)) return;
      keyboard.current = event.endCoordinates;
      apply(event);
    };
    const hidden = (event: KeyboardEvent) => {
      if (isForeignKeyboard(event)) return;
      keyboard.current = null;
      apply(event);
    };
    const subscriptions = [
      Keyboard.addListener('keyboardWillShow', shown),
      // The did-show frame is converted after the window became key again, so
      // it repairs a will-show frame that was rejected during the return.
      Keyboard.addListener('keyboardDidShow', shown),
      Keyboard.addListener('keyboardWillHide', hidden),
      Keyboard.addListener('keyboardDidHide', hidden),
      AppState.addEventListener('change', state => {
        if (state !== 'active') return;
        keyboard.current = Keyboard.isVisible()
          ? (Keyboard.metrics() ?? null)
          : null;
        apply();
      }),
    ];
    return () => subscriptions.forEach(subscription => subscription.remove());
  }, [apply, enabled]);

  const onLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const previous = host.current;
      host.current = event.nativeEvent.layout;
      if (!previous || previous.height !== host.current.height) apply();
    },
    [apply],
  );

  return { paddingBottom: enabled ? padding : 0, onLayout };
}
