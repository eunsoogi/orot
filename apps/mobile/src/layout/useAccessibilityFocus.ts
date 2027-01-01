import * as Navigation from '@react-navigation/native';
import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, type HostInstance } from 'react-native';

/**
 * Moves VoiceOver to the element holding the returned ref whenever `key` changes to a
 * value, such as the id of the record a screen has just shown. No key, no focus move.
 *
 * A screen under another one on the stack does not take focus: the move waits until that
 * screen is on top again and then runs once, for the latest key. Otherwise the stack's own
 * transition could cover it, as when a meal deleted on its detail returns to the 식단 home
 * (#3398). Outside a navigator the element counts as on top.
 */
export function useAccessibilityFocus<T extends HostInstance>(
  key: string | null | undefined,
  visible = true,
  onFocus?: () => void,
) {
  const ref = useRef<T>(null);
  const onTop = useScreenOnTop();
  const moved = useRef<string | null>(null);
  useEffect(() => {
    if (!key) {
      moved.current = null;
      return;
    }
    if (!visible || !onTop || !ref.current || moved.current === key) return;
    moved.current = key;
    AccessibilityInfo.sendAccessibilityEvent(ref.current, 'focus');
    onFocus?.();
  }, [key, onTop, visible, onFocus]);
  return ref;
}

// Many tests replace the navigation module with only `useIsFocused`, or provide a partial
// navigation object; both read as no navigator.
const ScreenNavigation: typeof Navigation.NavigationContext =
  Navigation.NavigationContext ?? createContext(undefined);

/** `useIsFocused` that also works outside a navigator, where it reports true. */
function useScreenOnTop(): boolean {
  const provided = useContext(ScreenNavigation);
  const navigation =
    typeof provided?.isFocused === 'function' &&
    typeof provided.addListener === 'function'
      ? provided
      : undefined;
  const [onTop, setOnTop] = useState(() => navigation?.isFocused() ?? true);
  useEffect(() => {
    if (!navigation) return;
    setOnTop(navigation.isFocused());
    const focus = navigation.addListener('focus', () => setOnTop(true));
    const blur = navigation.addListener('blur', () => setOnTop(false));
    return () => {
      focus();
      blur();
    };
  }, [navigation]);
  return onTop;
}
