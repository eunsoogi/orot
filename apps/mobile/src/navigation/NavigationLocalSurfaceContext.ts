import {
  createContext,
  useContext,
  useCallback,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  Platform,
  requireNativeComponent,
  type NativeSyntheticEvent,
  type SafeAreaInsetsChangeEvent,
  type ViewProps,
} from 'react-native';
import type {
  NavigationGeometryInsets,
  NavigationGeometryRect,
} from './navigationGeometryContracts';
import {
  initialLocalSurfaceState,
  updateLocalSurface,
  type NavigationLocalSurfaceMetric,
  type NavigationLocalSurfaceReading,
} from './navigationLocalSurfaceObservation';

// The existing root and viewport owners share this context. A route-local
// sensor is a sibling, and actual layout shares its settled display.
export type NavigationLocalSurfaceInitialMetrics = {
  readonly frame: NavigationGeometryRect;
  readonly insets: NavigationGeometryInsets;
};
type NavigationLocalSurfaceDisplay =
  | {
      readonly source: 'initial';
      readonly metrics: NavigationLocalSurfaceInitialMetrics;
    }
  | {
      readonly source: 'measured' | 'retained';
      readonly metrics: NavigationLocalSurfaceMetric;
    };
type NavigationLocalSurfaceValue = {
  readonly metric: NavigationLocalSurfaceMetric | null;
  readonly displayed: NavigationLocalSurfaceDisplay | null;
  readonly visual?: ReturnType<typeof createVisualInsets>;
};
export const NavigationLocalSurfaceContext =
  createContext<NavigationLocalSurfaceValue>({ metric: null, displayed: null });

export interface LocalSurfaceViewProps extends ViewProps {
  readonly onLocalSurfaceChange: (
    event: NativeSyntheticEvent<NavigationLocalSurfaceReading>,
  ) => void;
}
export const NativeNavigationLocalSurfaceView =
  Platform.OS === 'ios'
    ? requireNativeComponent<LocalSurfaceViewProps>(
        'NavigationLocalSurfaceView',
      )
    : null;

export function useNavigationLocalSurface() {
  return useContext(NavigationLocalSurfaceContext).metric;
}

export function useNavigationLocalSurfaceDisplay() {
  return useContext(NavigationLocalSurfaceContext).displayed;
}

function createVisualInsets() {
  let insets: NavigationGeometryInsets | null = null;
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => insets,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    publish: (next: NavigationGeometryInsets) => {
      if (
        insets &&
        insets.top === next.top &&
        insets.right === next.right &&
        insets.bottom === next.bottom &&
        insets.left === next.left
      )
        return;
      insets = next;
      listeners.forEach(listener => listener());
    },
  };
}
const unavailableVisualInsets = {
  subscribe: () => () => {},
  getSnapshot: () => null,
};

/** The official synchronous View event updates padding subscribers only.
 * Geometry and action owners do not rerender from this unordered event. */
export function useNavigationLocalSurfaceVisualInsets() {
  const visual =
    useContext(NavigationLocalSurfaceContext).visual ?? unavailableVisualInsets;
  return useSyncExternalStore(visual.subscribe, visual.getSnapshot);
}

export function useNavigationLocalSurfaceOwner(
  initial?: NavigationLocalSurfaceInitialMetrics,
) {
  // Match the original SafeAreaProvider's mount-only initialMetrics rule.
  const [initialAtMount] = useState(initial);
  const [state, setState] = useState(initialLocalSurfaceState);
  // RN documents this View event as a synchronous predisplay update.
  // Keep them independent of frame, generation, and local attachment authority.
  const [visual] = useState(createVisualInsets);
  const receiveVisualInsets = useCallback(
    ({ nativeEvent }: SafeAreaInsetsChangeEvent) =>
      visual.publish(nativeEvent.insets),
    [visual],
  );
  const receive = useCallback(
    ({ nativeEvent }: NativeSyntheticEvent<NavigationLocalSurfaceReading>) => {
      setState(current => updateLocalSurface(current, nativeEvent));
    },
    [],
  );
  const displayed: NavigationLocalSurfaceDisplay | null = state.metric
    ? { source: 'measured', metrics: state.metric }
    : state.lastMeasured
      ? { source: 'retained', metrics: state.lastMeasured }
      : initialAtMount
        ? { source: 'initial', metrics: initialAtMount }
        : null;
  return {
    value: { metric: state.metric, displayed, visual },
    receive,
    receiveVisualInsets,
  };
}
