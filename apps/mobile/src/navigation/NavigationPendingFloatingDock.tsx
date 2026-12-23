import { useContext, useLayoutEffect, useRef } from 'react';
import { StyleSheet, View, type ViewStyle } from 'react-native';
import {
  MeasuredFloatingActions,
  measuredFloatingActionTarget as target,
} from '../layout/MeasuredFloatingActions';
import { appSpacing } from '../layout/appSpacing';
import { NavigationWindowActionAttachment } from './NavigationWindowActionAttachment';
import { useNavigationWindowObservation } from './NavigationGeometryProvider';
import { useNavigationContentFrame } from './navigationContentFrame';
import { settleNavigationRequest } from './nativeNavigationActions';
import { pageActionDescriptor } from './navigationActionDescriptor';
import type {
  NavigationGlassAction,
  NavigationGlassActionEventHandler,
} from './NavigationGlassSurface';
import type { NavigationRouteAction } from './useNavigationPrimaryAction';

const gap = appSpacing.sm;

function usePendingDockLayout(enabled: boolean, hasBack: boolean) {
  const window = useNavigationWindowObservation();
  const frame = useNavigationContentFrame();
  if (
    !enabled ||
    !window.geometry ||
    window.presentationDetached ||
    window.geometry.hingeObservationPending ||
    frame?.side !== 'bottom' ||
    frame.availableContentFrame.width < target
  )
    return undefined;

  const available = frame.availableContentFrame;
  const sideBySide = hasBack && available.width >= 2 * target + gap;
  const minimum = sideBySide ? 2 * target + gap : target;
  const gutter = Math.min(gap, (available.width - minimum) / 2);
  const width = available.width - 2 * gutter;
  // One measured direct Back is never part of the task pager. Use two
  // end-dock rows only when there is no room for both complete targets.
  const stacked = hasBack && !sideBySide;
  const taskWidth = width - (hasBack && !stacked ? target + gap : 0);
  const pageSize = Math.floor((taskWidth + gap) / (target + gap));
  const insets: ViewStyle = {
    paddingLeft: available.x - frame.viewportFrame.x + gutter,
    paddingRight:
      frame.viewportFrame.x +
      frame.viewportFrame.width -
      available.x -
      available.width +
      gutter,
  };
  return { stacked, width, pageSize, insets };
}

/** Keep the original direct owner until the existing top surface has proof.
 * The fallback's gutters and Back must share the same measured aperture. */
export function usePendingNavigationDock({
  enabled,
  navigation,
  actions,
  disabled,
  onAction,
}: {
  readonly enabled: boolean;
  readonly navigation: readonly NavigationGlassAction[];
  readonly actions: readonly NavigationRouteAction[];
  readonly disabled: boolean;
  readonly onAction: NavigationGlassActionEventHandler;
}) {
  const contextual = navigation.every(action => action.id === 'back');
  const contextualBack = contextual
    ? navigation.find(action => action.id === 'back')
    : undefined;
  const layout = usePendingDockLayout(enabled, Boolean(contextualBack));
  const back = layout && contextualBack;
  return {
    // A task-only pending root has no native actions either. Do not mount an
    // empty padded surface that would consume the same measured aperture.
    ownsNavigation: Boolean(layout && contextual),
    insets: layout?.insets,
    dock: layout ? (
      <NavigationPendingFloatingDock
        layout={layout}
        back={back}
        actions={actions}
        disabled={disabled}
        onBack={() =>
          onAction({
            nativeEvent: { id: 'back' },
          } as Parameters<NavigationGlassActionEventHandler>[0])
        }
      />
    ) : null,
  };
}

/** Same direct Glass targets, never a manufactured top row or a menu. */
function NavigationPendingFloatingDock({
  layout,
  back,
  actions,
  disabled,
  onBack,
}: {
  readonly layout: NonNullable<ReturnType<typeof usePendingDockLayout>>;
  readonly back?: NavigationGlassAction;
  readonly actions: readonly NavigationRouteAction[];
  readonly disabled: boolean;
  readonly onBack: () => void;
}) {
  const window = useNavigationWindowObservation();
  const { epoch, isCurrent } = useContext(NavigationWindowActionAttachment);
  const committed = useRef<object | undefined>(undefined);
  const render = {};
  useLayoutEffect(() => {
    committed.current = render;
    return () => {
      if (committed.current === render) committed.current = undefined;
    };
  });
  const current = () =>
    committed.current === render &&
    isCurrent(epoch) &&
    window.isReadingCurrent(window.geometry);
  const descriptors = actions.map(action =>
    pageActionDescriptor(action, disabled),
  );
  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.group,
        back && styles.withBack,
        layout.stacked && styles.stacked,
        { width: layout.width },
      ]}
    >
      {back ? (
        <MeasuredFloatingActions
          inDock
          actions={[back]}
          position={layout.stacked ? { alignSelf: 'flex-start' } : undefined}
          activate={onBack}
          isCurrent={current}
          testID="navigation-direct-pending-back"
        />
      ) : null}
      <MeasuredFloatingActions
        inDock
        actions={descriptors}
        pageSize={layout.pageSize}
        testID="navigation-direct-pending-dock"
        activate={id => {
          const action = actions[descriptors.findIndex(item => item.id === id)];
          if (action)
            settleNavigationRequest(Promise.resolve(action.onPress()));
        }}
        isCurrent={current}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  group: {
    alignSelf: 'flex-end',
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap,
  },
  withBack: { justifyContent: 'space-between' },
  stacked: { flexDirection: 'column' },
});
