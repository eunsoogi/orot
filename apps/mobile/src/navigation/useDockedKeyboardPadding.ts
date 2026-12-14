import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import {
  createContext,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Dimensions,
  Keyboard,
  TextInput,
  type KeyboardEvent,
  type KeyboardMetrics,
  type LayoutChangeEvent,
  type LayoutRectangle,
} from 'react-native';
import {
  animateDockedKeyboardPadding,
  defaultKeyboardHideTiming,
  type KeyboardTiming,
} from './dockedKeyboardAnimation';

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
 * a real size is kept, and the padding never exceeds the keyboard's own height.
 * Any other show frame, such as an empty one from a return, is ignored so the
 * last valid local frame stays in effect; only this app's hide releases it.
 * React Native's global keyboard cache (`Keyboard.isVisible`, `metrics`) is
 * never read: it also records other apps' keyboards and carries no ownership.
 * Leaving the foreground changes nothing, so the app switcher still shows the
 * real screen. On return to active, a keyboard whose hide never reached this
 * app is released only if, after a short grace period, no input of this app
 * has focus and no newer local transition is confirmed. A lone did-show
 * for the retained keyboard is not confirmation without focus.
 */
export function isDockedKeyboardFrame(
  keyboard: KeyboardMetrics | null | undefined,
  windowHeight: number,
): keyboard is KeyboardMetrics {
  if (!keyboard) return false;
  const { screenY, height, width } = keyboard;
  return (
    [screenY, height, width, windowHeight].every(Number.isFinite) &&
    height > 0 &&
    width > 0 &&
    screenY > 0 &&
    // A docked keyboard ends at the window's bottom edge. Floating, split and
    // undocked keyboards report a hide instead, and a frame converted into a
    // missing or different window does not end there.
    Math.abs(screenY + height - windowHeight) <= 1
  );
}

export function dockedKeyboardPadding(
  host: Pick<LayoutRectangle, 'y' | 'height'> | null,
  keyboard: KeyboardMetrics | null | undefined,
  windowHeight: number,
): number {
  if (!host || !isDockedKeyboardFrame(keyboard, windowHeight)) return 0;
  return Math.min(
    keyboard.height,
    Math.max(0, host.y + host.height - keyboard.screenY),
  );
}

/** How long a return waits for focus or a keyboard event before it treats a
 * local keyboard whose hide was missed as gone. Not a display delay: the
 * screen stays as it was throughout. */
export const missedKeyboardHideGraceMs = 500;

/** The navigation root's docked keyboard, so chrome such as the tab bar
 * follows the same, ownership-checked state for visibility and height. */
export type DockedKeyboardState = { visible: boolean; height: number };
export const DockedKeyboardContext = createContext<DockedKeyboardState | null>(
  null,
);

const focusedInput = () => TextInput.State.currentlyFocusedInput();

/** A notification from another app's keyboard never changes this host. */
function isForeignKeyboard(event: KeyboardEvent | null | undefined) {
  return (
    event != null &&
    (event as { isEventFromThisApp?: boolean }).isEventFromThisApp === false
  );
}

export function useDockedKeyboardPadding(enabled = true) {
  const [state, setState] = useState({ padding: 0, visible: false, height: 0 });
  const host = useRef<LayoutRectangle | null>(null);
  const keyboard = useRef<KeyboardMetrics | null>(null);
  const apply = useCallback((event?: KeyboardTiming | null) => {
    const next = dockedKeyboardPadding(
      host.current,
      keyboard.current,
      Dimensions.get('window').height,
    );
    const visible = isDockedKeyboardFrame(
      keyboard.current,
      Dimensions.get('window').height,
    );
    const height = visible ? (keyboard.current?.height ?? 0) : 0;
    setState(previous => {
      if (
        previous.padding === next &&
        previous.visible === visible &&
        previous.height === height
      )
        return previous;
      if (previous.padding !== next) animateDockedKeyboardPadding(event);
      return { padding: next, visible, height };
    });
  }, []);

  useEffect(() => {
    if (!enabled) {
      keyboard.current = null;
      setState({ padding: 0, visible: false, height: 0 });
      return;
    }
    // Only this host's own local keyboard events are ownership evidence.
    keyboard.current = null;
    apply();
    let localEvents = 0;
    let grace: ReturnType<typeof setTimeout> | undefined;
    let returnEvents: number | undefined;
    // The direction of a will event whose did has not arrived yet. A did that
    // contradicts it is a late notification of an earlier transition and must
    // not reverse the newer one. A did on its own completes nothing pending.
    let direction: 'show' | 'hide' | undefined;
    // Set when a return released a keyboard whose hide was missed: a lone
    // did-show then counts only with focus, which tells a new keyboard from a
    // late did-show of the released one.
    let released = false;
    let lastHide: KeyboardTiming | undefined;
    const shown = (will: boolean) => (event: KeyboardEvent) => {
      if (isForeignKeyboard(event)) return;
      const frame = event.endCoordinates;
      const docked = isDockedKeyboardFrame(
        frame,
        Dimensions.get('window').height,
      );
      if (will) {
        // An invalid frame proves no new transition. It must not prevent
        // a lone did-hide from completing the last known keyboard state.
        if (!docked) return;
        direction = 'show';
        released = false;
      } else if (direction === 'hide') return;
      else if (
        (returnEvents === localEvents || (!direction && released)) &&
        !focusedInput()
      )
        return;
      else direction = undefined;
      // Only a valid local frame may provide geometry or renew the grace.
      if (!docked) return;
      localEvents += 1;
      released = false;
      keyboard.current = frame;
      apply(event);
    };
    const hidden = (will: boolean) => (event: KeyboardEvent) => {
      if (isForeignKeyboard(event)) return;
      if (will) direction = 'hide';
      else if (direction === 'show') return;
      else direction = undefined;
      released = false;
      localEvents += 1;
      if (
        keyboard.current &&
        Number.isFinite(event.duration) &&
        event.duration > 0
      )
        lastHide = { duration: event.duration, easing: event.easing };
      keyboard.current = null;
      apply(event);
    };
    const subscriptions = [
      Keyboard.addListener('keyboardWillShow', shown(true)),
      // The did-show frame is converted after the window became key again, so
      // it supplies the frame when the will-show frame of a return was empty.
      Keyboard.addListener('keyboardDidShow', shown(false)),
      Keyboard.addListener('keyboardWillHide', hidden(true)),
      Keyboard.addListener('keyboardDidHide', hidden(false)),
      subscribeToAppStateChanges(phase => {
        clearTimeout(grace);
        returnEvents = undefined;
        if (phase !== 'active') return;
        // Focus is this app's own signal; without a focused input no local
        // keyboard can remain, even if its hide was missed while away.
        const seen = localEvents;
        // A did-show can be a late callback from the retained keyboard even
        // while it still fits our window. A new valid will-show or renewed
        // focus can confirm it; matching geometry on its own cannot.
        if (keyboard.current) returnEvents = seen;
        grace = setTimeout(() => {
          returnEvents = undefined;
          if (seen !== localEvents || focusedInput() || !keyboard.current)
            return;
          released = true;
          direction = undefined;
          keyboard.current = null;
          apply(lastHide ?? defaultKeyboardHideTiming);
        }, missedKeyboardHideGraceMs);
      }),
    ];
    return () => {
      clearTimeout(grace);
      subscriptions.forEach(subscription => subscription.remove());
    };
  }, [apply, enabled]);

  const onLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const previous = host.current;
      host.current = event.nativeEvent.layout;
      if (!previous || previous.height !== host.current.height) apply();
    },
    [apply],
  );

  const visible = enabled && state.visible;
  const height = enabled ? state.height : 0;
  const shared = useMemo(() => ({ visible, height }), [visible, height]);
  return {
    paddingBottom: enabled ? state.padding : 0,
    keyboardVisible: visible,
    keyboard: shared,
    onLayout,
  };
}
