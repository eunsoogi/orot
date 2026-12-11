import type { NavigationController } from '../navigation/navigationController';
import { useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { AppState, StyleSheet, View } from 'react-native';
import type { NavigationRouteActions } from '../navigation/NavigationRouteAdapter';
import { NavigationRouteScrollView } from '../navigation/NavigationRouteScrollView';
import { NavigationLeaveStateRegistrationProvider } from '../navigation/useNavigationLeaveStateRegistration';
import { NavigationPrimaryActionContext } from '../navigation/useNavigationPrimaryAction';
import { appRouteIsScrollable } from '../navigation/appContentLayoutPolicy';
import type { AppRootTab } from '../navigation/rootTabs';
import { isAppAiRoute } from './AppConversationScene';
import { RetainedRootTabPresentation } from './RetainedRootTabPresentation';
import { processDiagnosticWitnessEnabled } from '../providers/processDiagnosticWitness';
import type { AppNavigationRoute } from './appNavigationRoute';

type RouteActions = NavigationRouteActions<AppNavigationRoute>;
const noLeaveState: RouteActions['registerLeaveState'] = () => () => {};

export function nonRootRouteOwnsScroll(route: RouteActions['route']) {
  return route.name !== 'root' && appRouteIsScrollable(route, 'conversation');
}

/**
 * A sibling tab and an in-progress transition can revoke actions without
 * changing the native route whose transcript remains mounted behind the fade.
 */
export function conversationTabAuthority(
  controller: NavigationController<AppNavigationRoute>,
  route: RouteActions['route'],
  isConversationSelected: () => boolean,
) {
  return {
    isOwnOverviewAnalysisCover: () => {
      if (route.name !== 'root' || !isConversationSelected()) return false;
      const { currentRoute, routes } = controller.getSnapshot();
      const index = routes.findIndex(candidate => candidate.key === route.key);
      const report = index < 0 ? undefined : routes[index + 1];
      if (
        report?.name !== 'overview-health-summary' &&
        report?.name !== 'overview-disease-possibilities'
      )
        return false;
      // Keep the read owner only under its report or that report's own citation.
      return (
        currentRoute.key === report.key ||
        (currentRoute.name === 'source-detail' &&
          routes.at(-2)?.key === report.key)
      );
    },
    isOwnHistorySourceCover: () => {
      const { currentRoute, routes } = controller.getSnapshot();
      return (
        route.name === 'conversation-history' &&
        currentRoute.name === 'source-detail' &&
        routes.at(-2)?.key === route.key
      );
    },
    isRouteCurrent: () => {
      const snapshot = controller.getSnapshot();
      return (
        snapshot.currentRoute.key === route.key &&
        (route.name === 'root' || !snapshot.isTransitioning)
      );
    },
    isEntryCurrent: () => {
      const snapshot = controller.getSnapshot();
      return (
        !snapshot.isTransitioning &&
        snapshot.currentRoute.key === route.key &&
        (route.name !== 'root' || isConversationSelected())
      );
    },
  };
}

/** Read the live app/route/tab intent; a covered host grants no action. */
export function rootTabPresentationGuards(
  controller: NavigationController<AppNavigationRoute>,
  route: RouteActions['route'],
  active: { readonly current: AppRootTab },
  retainRecords: boolean,
) {
  function current(tab: 'settings' | 'records') {
    return conversationTabAuthority(controller, route, () => {
      const phase = AppState.currentState;
      // A tap on the current root need not wait for the initial native phase.
      // Protected reads and row opens retain their own positive authority.
      return (
        phase !== 'inactive' &&
        phase !== 'background' &&
        phase !== 'extension' &&
        active.current === tab
      );
    }).isEntryCurrent;
  }
  return {
    isRootSettingsCurrent: current('settings'),
    isRootRecordsCurrent: retainRecords ? current('records') : undefined,
  };
}

/** Root tabs own their internal scroll wrappers; changing tabs must not remount Chat's native ScrollView. */
export function AppRetainedConversationTab({
  actions,
  activeTab,
  renderConversation,
  conversationOnOverview = false,
  isRootSettingsCurrent,
  isRootRecordsCurrent,
  children,
}: {
  readonly actions: RouteActions;
  readonly activeTab: AppRootTab;
  readonly renderConversation: (
    actions: RouteActions,
    overview?: ReactNode,
  ) => ReactNode;
  readonly conversationOnOverview?: boolean;
  readonly isRootSettingsCurrent?: () => boolean;
  /** Only supplied together with the Records retained-paint owner. */
  readonly isRootRecordsCurrent?: () => boolean;
  readonly children: ReactNode;
}) {
  const root = actions.route.name === 'root';
  const visible =
    root &&
    activeTab === (conversationOnOverview ? 'overview' : 'conversation');
  const retainSettings =
    Boolean(isRootSettingsCurrent) && !processDiagnosticWitnessEnabled();
  const settingsVisible = root && activeTab === 'settings';
  const [openedSettings, setOpenedSettings] = useState(settingsVisible);
  const retainedSettings = useRef(children);
  useLayoutEffect(() => {
    if (!retainSettings || !settingsVisible) return;
    retainedSettings.current = children;
    setOpenedSettings(true);
  }, [children, retainSettings, settingsVisible]);
  const recordsVisible = root && activeTab === 'records';
  const [openedRecords, setOpenedRecords] = useState(recordsVisible);
  const retainedRecords = useRef(children);
  useLayoutEffect(() => {
    if (!isRootRecordsCurrent || !recordsVisible) return;
    retainedRecords.current = children;
    setOpenedRecords(true);
  }, [children, isRootRecordsCurrent, recordsVisible]);
  const [opened, setOpened] = useState(visible);
  const retainedOverview = useRef(children);
  useLayoutEffect(() => {
    if (visible && conversationOnOverview) retainedOverview.current = children;
  }, [children, conversationOnOverview, visible]);
  useLayoutEffect(() => {
    if (visible && !opened) setOpened(true);
  }, [visible, opened]);
  const primary = useContext(NavigationPrimaryActionContext);
  const conversationActions = useMemo(
    () =>
      !root || visible
        ? actions
        : { ...actions, registerLeaveState: noLeaveState },
    [actions, root, visible],
  );
  if (!root)
    return isAppAiRoute(actions.route.name)
      ? renderConversation(actions)
      : children;
  return (
    <View style={styles.fill}>
      {(visible || opened) && (
        <RetainedRootTabPresentation visible={visible}>
          <NavigationLeaveStateRegistrationProvider
            registerLeaveState={conversationActions.registerLeaveState}
          >
            <NavigationPrimaryActionContext.Provider
              value={visible ? primary : null}
            >
              {renderConversation(
                conversationActions,
                conversationOnOverview
                  ? visible
                    ? children
                    : retainedOverview.current
                  : undefined,
              )}
            </NavigationPrimaryActionContext.Provider>
          </NavigationLeaveStateRegistrationProvider>
        </RetainedRootTabPresentation>
      )}
      {retainSettings && (settingsVisible || openedSettings) && (
        <RetainedRootTabPresentation
          visible={settingsVisible}
          isActionCurrent={isRootSettingsCurrent}
        >
          <NavigationLeaveStateRegistrationProvider
            registerLeaveState={
              settingsVisible ? actions.registerLeaveState : noLeaveState
            }
          >
            <NavigationPrimaryActionContext.Provider
              value={settingsVisible ? primary : null}
            >
              <NavigationRouteScrollView>
                {settingsVisible ? children : retainedSettings.current}
              </NavigationRouteScrollView>
            </NavigationPrimaryActionContext.Provider>
          </NavigationLeaveStateRegistrationProvider>
        </RetainedRootTabPresentation>
      )}
      {isRootRecordsCurrent && (recordsVisible || openedRecords) && (
        <RetainedRootTabPresentation
          visible={recordsVisible}
          isActionCurrent={isRootRecordsCurrent}
        >
          <NavigationLeaveStateRegistrationProvider
            registerLeaveState={
              recordsVisible ? actions.registerLeaveState : noLeaveState
            }
          >
            <NavigationPrimaryActionContext.Provider
              value={recordsVisible ? primary : null}
            >
              {recordsVisible ? children : retainedRecords.current}
            </NavigationPrimaryActionContext.Provider>
          </NavigationLeaveStateRegistrationProvider>
        </RetainedRootTabPresentation>
      )}
      {!visible &&
        !(retainSettings && settingsVisible) &&
        !(isRootRecordsCurrent && recordsVisible) &&
        (activeTab !== 'records' &&
        appRouteIsScrollable(actions.route, activeTab) ? (
          <NavigationRouteScrollView key={activeTab}>
            {children}
          </NavigationRouteScrollView>
        ) : (
          children
        ))}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
});
