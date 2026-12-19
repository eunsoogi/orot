import {
  createContext,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentRef,
  type ReactNode,
} from 'react';
import { StyleSheet, View } from 'react-native';
import { useAccessibilityFocus } from '../layout/useAccessibilityFocus';
import { useNavigationActionPlacement } from './useNavigationActionPlacement';

type Scroll = {
  readOffset(): number;
  observeViewportScroll(listener: () => void): () => void;
};

function createHeaderOwner() {
  let current: { body: ReactNode } | undefined;
  const listeners = new Set<() => void>();
  const update = () => listeners.forEach(listener => listener());
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    snapshot: () => current,
    mount(body: ReactNode) {
      const entry = { body };
      current = entry;
      update();
      return () => {
        if (current !== entry) return;
        current = undefined;
        update();
      };
    },
  };
}

const HeaderOwner = createContext<ReturnType<typeof createHeaderOwner> | null>(
  null,
);
const TitleOffset = createContext(0);

/** Reuse the route's real upper heading lane once. Sibling placement outside
 * the scroll clip keeps actions visible while the full-width body scrolls. */
export function NavigationRouteFloatingHeaderHost({
  scroll,
  children,
}: {
  readonly scroll: Scroll;
  readonly children: ReactNode;
}) {
  const [owner] = useState(createHeaderOwner);
  return (
    <HeaderOwner.Provider value={owner}>
      <HeaderOutlet owner={owner} scroll={scroll} />
      {children}
    </HeaderOwner.Provider>
  );
}

function HeaderOutlet({
  owner,
  scroll,
}: {
  readonly owner: ReturnType<typeof createHeaderOwner>;
  readonly scroll: Scroll;
}) {
  const current = useSyncExternalStore(owner.subscribe, owner.snapshot);
  return current ? (
    <FloatingHeader scroll={scroll}>{current.body}</FloatingHeader>
  ) : null;
}

function FloatingHeader({
  scroll,
  children,
}: {
  readonly scroll: Scroll;
  readonly children: ReactNode;
}) {
  const offset = useSyncExternalStore(
    scroll.observeViewportScroll,
    scroll.readOffset,
  );
  return (
    <View style={styles.header} testID="navigation-route-floating-header">
      <TitleOffset.Provider
        value={Math.max(0, Number.isFinite(offset) ? offset : 0)}
      >
        {children}
      </TitleOffset.Provider>
    </View>
  );
}

/** Reserve the existing row only for routes that intentionally float actions. */
export function useNavigationRouteFloatingHeader(
  body: ReactNode,
  enabled: boolean,
) {
  const owner = useContext(HeaderOwner);
  useLayoutEffect(
    () => (enabled ? owner?.mount(body) : undefined),
    [body, enabled, owner],
  );
  return enabled && owner !== null;
}

export function useNavigationRouteFloatingHeaderAvailable(
  floatWithoutRail?: Parameters<typeof useNavigationActionPlacement>[0],
) {
  const owner = useContext(HeaderOwner);
  const placement = useNavigationActionPlacement(floatWithoutRail);
  return placement === 'header' && owner !== null;
}

/** A floated action does not pin its title; the original heading scrolls out
 * within its own clip with the same accessible visible lifetime. */
export function NavigationFloatingRouteTitle({
  children,
  accessibilityAction,
}: {
  readonly children: ReactNode;
  readonly accessibilityAction?: {
    readonly title: string;
    readonly label: string;
    readonly focusKey?: string | null;
    readonly onPress: () => void;
  };
}) {
  const offset = useContext(TitleOffset);
  const [height, setHeight] = useState(0);
  const clipped = height > 0 && offset >= height;
  // A retained scroll may arrive before this title's first native layout.
  const awaitingHeight = offset > 0 && !(height > 0);
  const shortcut = clipped || awaitingHeight ? undefined : accessibilityAction;
  const hasShortcut = shortcut !== undefined;
  const titleRef = useAccessibilityFocus<ComponentRef<typeof View>>(
    accessibilityAction?.focusKey,
    hasShortcut,
  );
  const exposure = useMemo(() => ({ hasShortcut }), [hasShortcut]);
  const visible = useRef<typeof exposure | undefined>(undefined);
  useLayoutEffect(() => {
    if (!exposure.hasShortcut) return;
    visible.current = exposure;
    return () => {
      if (visible.current === exposure) visible.current = undefined;
    };
  }, [exposure]);
  return (
    <View
      ref={accessibilityAction ? titleRef : undefined}
      accessible={hasShortcut || undefined}
      accessibilityRole={hasShortcut ? 'header' : undefined}
      accessibilityLabel={shortcut?.title}
      accessibilityActions={
        shortcut ? [{ name: 'activate', label: shortcut.label }] : undefined
      }
      onAccessibilityAction={
        shortcut
          ? ({ nativeEvent }) => {
              if (
                visible.current === exposure &&
                nativeEvent.actionName === 'activate'
              )
                shortcut.onPress();
            }
          : undefined
      }
      accessibilityElementsHidden={clipped}
      importantForAccessibility={clipped ? 'no-hide-descendants' : 'auto'}
      onLayout={({ nativeEvent: { layout } }) => setHeight(layout.height)}
      style={styles.title}
    >
      <View
        accessibilityElementsHidden={hasShortcut || undefined}
        importantForAccessibility={
          hasShortcut ? 'no-hide-descendants' : undefined
        }
        style={
          offset > 0 ? { transform: [{ translateY: -offset }] } : undefined
        }
      >
        {children}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  header: { overflow: 'hidden', width: '100%' },
  title: { overflow: 'hidden' },
});
