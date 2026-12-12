import { RetainedDietRoot } from './RetainedDietRoot';
import type { NavigationController } from '../navigation/navigationController';
import { useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import type { NavigationRouteActions } from '../navigation/NavigationRouteAdapter';
import { NavigationRouteScrollView } from '../navigation/NavigationRouteScrollView';
import { NavigationLeaveStateRegistrationProvider } from '../navigation/useNavigationLeaveStateRegistration';
import { NavigationPrimaryActionContext } from '../navigation/useNavigationPrimaryAction';
import { appRouteIsScrollable } from '../navigation/appContentLayoutPolicy';
import type { AppRootTab } from '../navigation/rootTabs';
import { isAppAiRoute } from './AppConversationScene';
import {
  RetainedRootTabPresentation,
  rootTabPhaseAdmitted,
} from './RetainedRootTabPresentation';
import { processDiagnosticWitnessEnabled } from '../providers/processDiagnosticWitness';
import type { AppNavigationRoute } from './appNavigationRoute';
type RouteActions = NavigationRouteActions<AppNavigationRoute>;
const noLeaveState: RouteActions['registerLeaveState'] = () => () => {};
export function nonRootRouteOwnsScroll(route: RouteActions['route']) {
  return route.name !== 'root' && appRouteIsScrollable(route, 'conversation');
}
/** Tab and transition ownership differs from retained transcript presentation. */
export function conversationTabAuthority(
  controller: NavigationController<AppNavigationRoute>,
  route: RouteActions['route'],
  isConversationSelected: () => boolean,
  ownsHistoryCover?: (routes: readonly RouteActions['route'][]) => boolean,
) {
  return {
    isOwnOverviewAnalysisCover: () => {
      if (route.name !== 'root' || !isConversationSelected()) return false;
      const { currentRoute, routes } = controller.getSnapshot();
      const index = routes.findIndex(candidate => candidate.key === route.key);
      const report = index < 0 ? undefined : routes[index + 1];
      if (
        report?.name !== 'overview-health-summary' &&
        report?.name !== 'overview-disease-possibilities' &&
        report?.name !== 'overview-daily-summary'
      )
        return false;
      // Only its report, the registered History child or its own citation.
      return (
        currentRoute.key === report.key ||
        (routes.at(-2) === report &&
          (currentRoute.name === 'source-detail' ||
            ownsHistoryCover?.([route, report, currentRoute]) === true))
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
  const current = (tab: AppRootTab) =>
    conversationTabAuthority(
      controller,
      route,
      () => active.current === tab && rootTabPhaseAdmitted(tab),
    ).isEntryCurrent;
  return {
    isRootSettingsCurrent: current('settings'),
    isRootDietCurrent: current('diet'),
    isRootRecordsCurrent: retainRecords ? current('records') : undefined,
  };
}

export function AppRetainedConversationTab({
  actions,
  activeTab,
  renderConversation,
  conversationOnOverview = false,
  isRootSettingsCurrent,
  isRootDietCurrent,
  captureDietTab,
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
  readonly isRootDietCurrent?: () => boolean;
  readonly captureDietTab?: () => () => boolean;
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
      {isRootDietCurrent && (
        <RetainedDietRoot
          key={actions.route.key}
          visible={activeTab === 'diet'}
          isCurrent={isRootDietCurrent}
          captureTab={captureDietTab}
          registerLeaveState={actions.registerLeaveState}
        >
          {children}
        </RetainedDietRoot>
      )}
      {!visible &&
        !(isRootDietCurrent && activeTab === 'diet') &&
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
