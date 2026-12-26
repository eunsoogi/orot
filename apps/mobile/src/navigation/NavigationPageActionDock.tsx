import { useLayoutEffect, useRef, useState } from 'react';
import { useRetainedRootRailActivation } from './NavigationWindowActionAttachment';
import { ActionSheetIOS, Platform, useWindowDimensions } from 'react-native';
import { navigationText } from '../i18n/navigation';
import {
  pageActionDescriptor,
  pageActionMeasurementRevision,
} from './navigationActionDescriptor';
import { NavigationPageActionButtons } from './NavigationPageActionButtons';
import type { NavigationSurface } from './NavigationActionBar';
import {
  NavigationGlassSurface,
  type NavigationGlassAction,
  type NavigationGlassSurfaceProps,
} from './NavigationGlassSurface';
import { settleNavigationRequest } from './nativeNavigationActions';
import * as menuObservation from './navigationTestObservation';
import { navigationPageOverflowAction } from './navigationPageOverflowAction';
import {
  fittedPageRailRun,
  splitMeasuredPageActions,
} from './navigationPageActionLayout';
import { splitPageActions, withMoreAction } from './navigationPinnedAction';
import { useNavigationContentFrame } from './navigationContentFrame';
import type { NavigationRouteAction } from './useNavigationPrimaryAction';
/** One page-owned group shares the navigation overlay's measured clearance. */
export function NavigationPageActionDock({
  actions,
  capacity,
  compactBottom = false,
  reserveLeadingAction = false,
  disabled,
  isDarkAppearance,
  isRail,
  navigationActions = [],
  onRowMetrics,
  routeKey,
  railAlignment,
  surface: Surface,
  surfaceProps,
}: {
  actions: readonly NavigationRouteAction[];
  capacity: number;
  compactBottom?: boolean;
  reserveLeadingAction?: boolean;
  disabled: boolean;
  isDarkAppearance: boolean;
  isRail: boolean;
  navigationActions?: readonly NavigationGlassAction[];
  onRowMetrics?: (metrics: {
    navigationWidths: number[];
    actionWidths: number[];
    height: number;
  }) => void;
  routeKey: string;
  railAlignment?: 'start' | 'end';
  surface: NavigationSurface;
  surfaceProps: Partial<NavigationGlassSurfaceProps>;
}) {
  const current = useRef({ actions, routeKey, disabled });
  current.current = { actions, routeKey, disabled };
  const alive = useRef(true);
  const retainedRailActivation = useRetainedRootRailActivation();
  const sheetOpen = useRef(false);
  useLayoutEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (sheetOpen.current) ActionSheetIOS.dismissActionSheet();
    };
  }, []);
  const { width, fontScale } = useWindowDimensions();
  const [metrics, setMetrics] = useState<{
    revision: string;
    width: number;
    widths: number[];
    heights: number[];
  }>();
  const nativeBottom =
    !isRail && Platform.OS === 'ios' && Surface === NavigationGlassSurface;
  const revision = pageActionMeasurementRevision(
    routeKey,
    width,
    fontScale,
    navigationActions,
    actions,
  );
  const contentFrame = useNavigationContentFrame();
  const availableWidth = contentFrame?.availableContentFrame.width ?? width;
  // Retain the 72-point fallback Back target and a separate gap when sharing a row.
  const contextualClearance = reserveLeadingAction ? 88 : 0;
  const bottomCapacity = Math.max(
    1,
    Math.floor(
      (availableWidth - 40 - contextualClearance) /
        (120 * Math.max(1, fontScale)),
    ),
  );
  const split = nativeBottom
    ? metrics?.revision === revision
      ? splitMeasuredPageActions(
          actions,
          metrics.widths.slice(navigationActions.length),
          metrics.width,
          [],
          compactBottom ? 16 : 44,
        )
      : { visible: [], overflow: actions }
    : splitPageActions(actions, isRail ? capacity : bottomCapacity);
  const { overflow } = split;
  const invoke = (id: string) => {
    const now = current.current;
    const action = now.actions.find(item => item.id === id);
    if (
      !alive.current ||
      retainedRailActivation?.current() === false ||
      now.routeKey !== routeKey ||
      now.disabled ||
      !action ||
      action.registrationRevision !==
        actions.find(item => item.id === id)?.registrationRevision ||
      action.disabled
    )
      return;
    settleNavigationRequest(Promise.resolve(action.onPress()));
  };
  const showOverflow = () => {
    menuObservation.observePageMenuAttempt(
      routeKey,
      current.current,
      alive.current,
    );
    if (
      !alive.current ||
      current.current.routeKey !== routeKey ||
      current.current.disabled
    )
      return;
    const names = overflow.map(action => action.label);
    sheetOpen.current = true;
    menuObservation.observeNavigationTest('menu-show-request', { routeKey });
    ActionSheetIOS.showActionSheetWithOptions(
      {
        options: [...names, navigationText.closeActionMenu],
        cancelButtonIndex: names.length,
        disabledButtonIndices: overflow.flatMap((action, index) =>
          action.disabled || disabled ? [index] : [],
        ),
        // A destructive action merged into More keeps its red warning.
        destructiveButtonIndex: overflow.flatMap((action, index) =>
          action.destructive ? [index] : [],
        ),
      },
      index => {
        sheetOpen.current = false;
        const selected = overflow[index];
        if (selected) invoke(selected.id);
      },
    );
  };
  const more = navigationPageOverflowAction(showOverflow);
  const shown = withMoreAction(split, more);
  const describe = (action: NavigationRouteAction) =>
    pageActionDescriptor(action, disabled);
  const descriptors = shown.map(describe);
  useLayoutEffect(() => {
    if (!nativeBottom || !metrics || metrics.revision !== revision) return;
    const navigationWidths = metrics.widths.slice(0, navigationActions.length);
    const actionWidths = metrics.widths.slice(navigationActions.length, -1);
    if (
      navigationWidths.length === navigationActions.length &&
      actionWidths.length === actions.length &&
      metrics.heights?.length ===
        navigationActions.length + actions.length + 1 &&
      metrics.heights.every(value => Number.isFinite(value) && value >= 0)
    )
      onRowMetrics?.({
        navigationWidths,
        actionWidths,
        height: Math.max(0, ...metrics.heights.slice(0, -1)),
      });
  }, [
    nativeBottom,
    metrics,
    revision,
    navigationActions.length,
    actions.length,
    onRowMetrics,
  ]);
  // React page actions use the same dock allocation as the native surface.
  const side = surfaceProps.layoutMode;
  const fitted = fittedPageRailRun(shown, surfaceProps, railAlignment);
  const railPosition =
    side === 'left' || side === 'right'
      ? {
          top: fitted.top,
          bottom: fitted.bottom,
          ...(side === 'left'
            ? { left: surfaceProps.railRightInset }
            : { right: surfaceProps.railRightInset }),
        }
      : undefined;
  const dispatch = (id: string) =>
    id === 'overflow' ? showOverflow() : invoke(id);
  return (
    <Surface
      {...surfaceProps}
      railTopInset={fitted.top}
      railBottomInset={fitted.bottom}
      clearChrome
      actionPresentationRevision={JSON.stringify(
        actions.map(action => action.registrationRevision),
      )}
      actions={descriptors}
      isPageDock
      pageMetricsRequest={
        nativeBottom
          ? {
              revision,
              actions: [
                ...navigationActions,
                ...[...actions, more].map(describe),
              ],
            }
          : undefined
      }
      onPageMetrics={
        nativeBottom
          ? ({ nativeEvent }) => {
              if (nativeEvent.revision === revision) setMetrics(nativeEvent);
            }
          : undefined
      }
      onAction={({ nativeEvent }) =>
        dispatch(nativeEvent.id.replace(/^page:/, ''))
      }
      testID="navigation-page-action-surface"
    >
      <NavigationPageActionButtons
        actions={shown}
        disabled={disabled}
        isDarkAppearance={isDarkAppearance}
        onPress={dispatch}
        rail={railPosition}
      />
    </Surface>
  );
}
