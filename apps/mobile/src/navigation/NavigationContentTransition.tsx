import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import { useContext, useEffect, useLayoutEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import {
  Animated,
  AppState,
  Dimensions,
  Easing,
  StyleSheet,
} from 'react-native';
import { NavigationFadeVeil } from './NavigationFadeVeil';
import { NavigationMotionContext } from './NavigationMotionContext';
import { useNavigationCoverDiagnostic } from './navigationVisibilityDiagnostics';

interface NavigationContentTransitionProps {
  readonly transitionKey: string;
  readonly children: ReactNode;
}

// Half strength is clearly visible as a fade; a quarter was not. The content
// under it stays readable from the first frame, so it never becomes a cover.
const incomingTint = 0.5;

/** Change the visible root and its action owner together. Fade only a sibling
 * tint on the incoming route: its content remains visible and native glass
 * ancestors stay fully opaque. Never retain an outgoing subtree for motion. */
export function NavigationContentTransition({
  transitionKey,
  children,
}: NavigationContentTransitionProps) {
  const reduceMotion = useContext(NavigationMotionContext);
  const previousKey = useRef(transitionKey);
  const retireTint = useRef<() => void>(() => {});
  const veilOpacity = useRef(new Animated.Value(0)).current;

  useLayoutEffect(() => {
    const changed = previousKey.current !== transitionKey;
    previousKey.current = transitionKey;
    const phase = AppState.currentState;
    if (
      !changed ||
      reduceMotion ||
      phase === 'inactive' ||
      phase === 'background'
    ) {
      veilOpacity.setValue(0);
      return;
    }

    let owned = true;
    const retire = () => {
      owned = false;
    };
    retireTint.current = retire;
    veilOpacity.setValue(incomingTint);
    const reveal = Animated.timing(veilOpacity, {
      toValue: 0,
      duration: 240,
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
      isInteraction: false,
    });
    // Completion owns only the current decorative opacity, never route
    // visibility or interactivity. Invalidate before stop can reply synchronously.
    reveal.start(() => {
      if (!owned) return;
      retire();
      veilOpacity.setValue(0);
    });
    return () => {
      retire();
      reveal.stop();
    };
  }, [reduceMotion, transitionKey, veilOpacity]);

  useEffect(() => {
    // Lifecycle and size changes cancel only the decorative tint. They never
    // replace the selected route, reload data, or introduce an access grant.
    const settle = () => {
      retireTint.current();
      veilOpacity.stopAnimation();
      veilOpacity.setValue(0);
    };
    const appState = subscribeToAppStateChanges(state => {
      if (state === 'active' || state === 'inactive' || state === 'background')
        settle();
    });
    const dimensions = Dimensions.addEventListener('change', settle);
    return () => {
      appState.remove();
      dimensions.remove();
    };
  }, [veilOpacity]);

  // Retain the content-free diagnostic: a decorative tint is never a cover.
  useNavigationCoverDiagnostic(false);
  return (
    <Animated.View testID="navigation-content-transition" style={styles.fill}>
      {children}
      <NavigationFadeVeil opacity={veilOpacity} />
    </Animated.View>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1, opacity: 1 } });
