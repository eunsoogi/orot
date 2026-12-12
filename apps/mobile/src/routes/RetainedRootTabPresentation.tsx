import type { AppRootTab } from '../navigation/rootTabs';
import { createContext, useContext, useMemo, type ReactNode } from 'react';
import type { NavigationRouteActions } from '../navigation/navigationRouteContracts';
import { AppState, StyleSheet, View } from 'react-native';

/** Root intent can retire actions before React commits the replacement tab. */
export const RootTabPresentationAction = createContext<(() => boolean) | null>(
  null,
);

const RootTabPresentationVisible = createContext(true);

/** Diet data admission needs a positive scene; older Settings/Records actions
 * keep their existing startup behavior until the native phase arrives. */
export function rootTabPhaseAdmitted(tab: AppRootTab) {
  const phase = AppState.currentState;
  return tab === 'diet'
    ? phase === 'active'
    : phase !== 'inactive' && phase !== 'background' && phase !== 'extension';
}

/** Presentation cover is not a storage owner. It only retires UI activity
 * and prevents old callbacks from opening another route. */
export function useRootTabPresentation<Name extends string>(
  actions: NavigationRouteActions<Name>,
) {
  const visible = useContext(RootTabPresentationVisible);
  const isActionCurrent = useContext(RootTabPresentationAction);
  const scopedActions = useMemo(() => {
    if (!isActionCurrent) return actions;
    return {
      ...actions,
      push: (name: Name) => (isActionCurrent() ? actions.push(name) : null),
      ...(actions.pushOwned && {
        pushOwned: (name: Name) =>
          isActionCurrent() ? (actions.pushOwned?.(name) ?? null) : null,
      }),
      replace: (name: Name) =>
        isActionCurrent() ? actions.replace(name) : null,
      onBack: async () => isActionCurrent() && (await actions.onBack()),
      onHome: async () => isActionCurrent() && (await actions.onHome()),
      registerLeaveState: (
        source: Parameters<typeof actions.registerLeaveState>[0],
      ) => (isActionCurrent() ? actions.registerLeaveState(source) : () => {}),
    };
  }, [actions, isActionCurrent]);
  const guard = <T,>(action: () => T) =>
    isActionCurrent ? () => (isActionCurrent() ? action() : undefined) : action;
  return { visible, actions: scopedActions, guard };
}

export function useRootTabActionGuard() {
  const current = useContext(RootTabPresentationAction);
  return {
    retained: current !== null,
    guard:
      <T,>(action: () => T) =>
      () =>
        !current || (AppState.currentState === 'active' && current())
          ? action()
          : undefined,
  };
}

/** Keep the same viewport on a covered root without exposing its controls. */
export function RetainedRootTabPresentation({
  visible,
  presentationActive = true,
  isActionCurrent,
  children,
}: {
  readonly visible: boolean;
  readonly presentationActive?: boolean;
  readonly isActionCurrent?: () => boolean;
  readonly children: ReactNode;
}) {
  const presented = visible && presentationActive;
  return (
    <View
      accessibilityElementsHidden={!presented}
      importantForAccessibility={presented ? 'auto' : 'no-hide-descendants'}
      pointerEvents={presented ? 'auto' : 'none'}
      style={[styles.viewport, !presented && styles.covered]}
    >
      <RootTabPresentationAction.Provider value={isActionCurrent ?? null}>
        <RootTabPresentationVisible.Provider
          value={isActionCurrent ? presented : true}
        >
          {children}
        </RootTabPresentationVisible.Provider>
      </RootTabPresentationAction.Provider>
    </View>
  );
}

const styles = StyleSheet.create({
  viewport: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  covered: { opacity: 0 },
});
