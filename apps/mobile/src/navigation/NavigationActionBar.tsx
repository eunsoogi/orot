import type { ComponentType } from 'react';
import { useContext, useEffect, useState } from 'react';
import { Keyboard, StyleSheet, useColorScheme, View } from 'react-native';
import { navigationText } from '../i18n/navigation';
import {
  NavigationGlassSurface,
  type NavigationGlassSurfaceProps,
} from './NavigationGlassSurface';
import type { NavigationController } from './navigationController';
import { useNavigationSnapshot } from './useNavigationSnapshot';
import { DockedKeyboardContext } from './useDockedKeyboardPadding';
import {
  createNativeNavigationBindings,
  settleNavigationRequest,
} from './nativeNavigationActions';
import type { NavigationRootTabs } from './rootTabs';
import { NavigationActionButton } from './NavigationActionButton';
import { RootTabActions } from './RootTabActions';
import { NavigationActionBarPresentation } from './NavigationActionBarPresentation';
import type {
  NavigationRouteAction,
  NavigationRouteBackAction,
} from './useNavigationPrimaryAction';
import { NavigationCompactChromeContext } from './NavigationTopChrome';
import { useNavigationGeometry } from './NavigationGeometryProvider';
import { keyboardOutsideNavigationRail } from './keyboardOutsideNavigationRail';
import { ViewportRailKeyboardClear } from './useRetainedAttachedRail';
import { appSpacing } from '../layout/appSpacing';

export type NavigationSurfaceProps = NavigationGlassSurfaceProps;
export type NavigationSurface = ComponentType<NavigationSurfaceProps>;

export interface NavigationPrimaryAction {
  /** Opaque active registration generation; callbacks do not renew it. */
  readonly registrationRevision?: number;
  readonly label: string;
  readonly accessibilityLabel: string;
  readonly onPress: () => void | Promise<unknown>;
  readonly testID: string;
  readonly systemImageName?: string;
  /** Compact visible title; the accessibility label retains the full action name. */
  readonly navigationLabel?: string;
  /** Explicit priority overrides registration order when a row needs More. */
  readonly navigationPriority?: 'primary' | 'secondary';
  readonly destructive?: boolean;
  readonly disabled?: boolean;
  /** Page actions default to prominent glass; 'secondary' keeps a neutral utility surface. */
  readonly emphasis?: 'primary' | 'secondary';
  /** Duo rail slot on non-root screens; 'top' sits under Back, 'bottom' at the rail end. */
  readonly railAnchor?: NavigationRailAnchor;
}

export type NavigationRailAnchor = 'default' | 'top' | 'bottom';

export interface NavigationActionBarProps<Name extends string> {
  readonly controller: NavigationController<Name>;
  readonly leaveDisabled?: boolean;
  /** Leaving is blocked for a moment only; the buttons keep their available look. */
  readonly leavePaused?: boolean;
  readonly primaryAction?: NavigationPrimaryAction;
  readonly pageActions?: readonly NavigationRouteAction[];
  readonly routeBackAction?: NavigationRouteBackAction;
  readonly routeKey?: string;
  readonly safeAreaHandledByParent?: boolean;
  readonly keyboardVisible?: boolean;
  // Tests can inject a fallback surface to exercise the non-native controls.
  readonly surface?: NavigationSurface;
  readonly rootTabs?: NavigationRootTabs;
}

/** Keeps contextual actions fixed while root tabs reclaim a keyboard-hidden bottom inset. */
export function NavigationActionBar<Name extends string>({
  controller,
  leaveDisabled = false,
  leavePaused = !leaveDisabled,
  primaryAction,
  pageActions = [],
  routeBackAction,
  routeKey = snapshotRouteFallback,
  safeAreaHandledByParent = false,
  keyboardVisible,
  surface: Surface = NavigationGlassSurface,
  rootTabs,
}: NavigationActionBarProps<Name>) {
  const snapshot = useNavigationSnapshot(controller);
  const chrome = useContext(NavigationCompactChromeContext);
  const isDarkAppearance = useColorScheme() === 'dark';
  const [systemKeyboardHeight, setSystemKeyboardHeight] = useState(0);
  // Under the navigation root, follow its ownership-checked keyboard state so
  // the bar and the root padding never disagree after a return.
  const rootKeyboard = useContext(DockedKeyboardContext);
  const isKeyboardVisible =
    keyboardVisible ?? rootKeyboard?.visible ?? systemKeyboardHeight > 0;
  const viewportClear = useContext(ViewportRailKeyboardClear);
  const geometry = useNavigationGeometry();
  const railKeyboardClear =
    viewportClear ?? keyboardOutsideNavigationRail(geometry);
  const keyboardHeight = rootKeyboard?.height ?? systemKeyboardHeight;

  useEffect(() => {
    const showSubscription = Keyboard.addListener('keyboardDidShow', event =>
      setSystemKeyboardHeight(event.endCoordinates.height),
    );
    const hideSubscription = Keyboard.addListener('keyboardDidHide', () =>
      setSystemKeyboardHeight(0),
    );
    return () => {
      showSubscription.remove();
      hideSubscription.remove();
    };
  }, []);

  const backDisabled = snapshot.isTransitioning || leaveDisabled;
  if (
    !snapshot.canGoBack &&
    !routeBackAction &&
    !primaryAction &&
    !pageActions.length &&
    !rootTabs
  ) {
    return null;
  }

  const nativeBindings = createNativeNavigationBindings({
    controller,
    snapshot,
    backDisabled,
    backPaused: leavePaused,
    routeBackAction,
    rootTabs,
  });

  const currentRoute = () => {
    const live = controller.getSnapshot();
    return live.currentRoute === snapshot.currentRoute && !live.isTransitioning;
  };
  const fallbackBack = {
    accessibilityLabel: navigationText.back.accessibilityLabel,
    disabled: backDisabled,
    paused: leavePaused,
    isDarkAppearance,
    symbol: 'chevron.backward',
    onPress: () =>
      currentRoute() &&
      settleNavigationRequest(
        routeBackAction
          ? Promise.resolve(routeBackAction.onPress())
          : controller.requestBack(),
      ),
    testID: 'navigation-back',
  };

  const visible = nativeBindings.actions.filter(
    action =>
      !(chrome.moveSettings && action.id === 'tab-settings') &&
      !(chrome.hideBack && action.id === 'back'),
  );
  const directPages =
    chrome.directCount === null
      ? pageActions
      : pageActions
          .slice(0, chrome.directCount)
          .filter(action => chrome.commit?.includes(action) ?? true);
  const bindCurrent = <Action extends NavigationPrimaryAction>(
    action: Action,
  ) => ({
    ...action,
    onPress: () => (currentRoute() ? action.onPress() : undefined),
  });
  const directPrimary =
    chrome.directCount === 0 || !primaryAction
      ? undefined
      : bindCurrent(primaryAction);
  if (
    !visible.length &&
    !directPages.length &&
    !directPrimary &&
    !chrome.commit?.save &&
    !chrome.commit?.reason
  )
    return null;
  const actions = (
    <View
      style={rootTabs ? styles.rootTabs : styles.actions}
      testID="bottom-navigation-action-bar"
    >
      {/* Keep contextual Back first, ahead of persistent root tabs in the rail. */}
      {!chrome.hideBack &&
      (routeBackAction || (snapshot.canGoBack && !rootTabs)) ? (
        <NavigationActionButton clearChrome {...fallbackBack} />
      ) : null}
      {rootTabs ? (
        <RootTabActions
          controller={controller}
          disabled={backDisabled}
          paused={leavePaused}
          rootTabs={rootTabs}
          hideSettings={chrome.moveSettings}
        />
      ) : null}
    </View>
  );

  const reclaimRootTabInset =
    rootTabs && !isKeyboardVisible && !safeAreaHandledByParent;
  return (
    <NavigationActionBarPresentation
      actionTabKey={rootTabs?.contentKey ?? rootTabs?.activeTab}
      actions={visible}
      bottomActions={actions}
      fallbackRailBack={
        <NavigationActionButton clearChrome {...fallbackBack} rail />
      }
      isDarkAppearance={isDarkAppearance}
      keyboardHeight={
        isKeyboardVisible && !railKeyboardClear ? keyboardHeight : 0
      }
      keyboardVisible={isKeyboardVisible}
      onAction={nativeBindings.onAction}
      primaryAction={directPrimary}
      pageActions={directPages.map(bindCurrent)}
      pageActionsDisabled={snapshot.isTransitioning}
      routeKey={routeKey}
      reclaimRootTabInset={Boolean(reclaimRootTabInset)}
      safeAreaHandledByParent={safeAreaHandledByParent}
      surface={Surface}
    />
  );
}

const snapshotRouteFallback = 'navigation';

const styles = StyleSheet.create({
  actions: {
    flexDirection: 'row',
    justifyContent: 'flex-start',
    gap: appSpacing.sm,
  },
  rootTabs: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-around',
  },
});
