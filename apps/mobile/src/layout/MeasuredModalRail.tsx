import {
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  StyleSheet,
  useWindowDimensions,
  View,
  type ModalProps,
  type ViewStyle,
} from 'react-native';
import {
  SafeAreaInsetsContext,
  SafeAreaProvider,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import {
  NavigationGeometryProvider,
  useNavigationWindowObservation,
} from '../navigation/NavigationGeometryProvider';
import {
  navigationPageActionPlacement,
  occupiedAttachedShortNavigationEdge,
  observedNavigationSide,
} from '../navigation/navigationDuoGeometry';
import { NavigationWindowActionAttachment } from '../navigation/NavigationWindowActionAttachment';
import { useRetainedMeasuredModalRail } from './useRetainedMeasuredModalRail';
import { ModalGlassCloseAction } from './ModalGlassCloseAction';
import { useMeasuredFullscreenActionLane } from './useMeasuredFullscreenActionLane';
import {
  measuredModalStyle,
  usePreserveMeasuredModalPresenter,
  type RailPreservingFullscreenPresentation,
} from './useRailPreservingModal';

export const fullWindowOrientations: ModalProps['supportedOrientations'] = [
  'portrait',
  'portrait-upside-down',
  'landscape-left',
  'landscape-right',
];

export function MeasuredModalGeometry({
  children,
}: {
  readonly children: ReactNode;
}) {
  const parentInsets = useContext(SafeAreaInsetsContext);
  const { width, height } = useWindowDimensions();
  // A standalone modal must mount its inline contents before its first native
  // safe-area event. This initial view layout cannot admit a physical rail.
  const initialMetrics =
    parentInsets == null
      ? {
          frame: { x: 0, y: 0, width, height },
          insets: { top: 0, right: 0, bottom: 0, left: 0 },
        }
      : undefined;
  return (
    <SafeAreaProvider initialMetrics={initialMetrics}>
      <NavigationGeometryProvider>{children}</NavigationGeometryProvider>
    </SafeAreaProvider>
  );
}

/** A route measurement may choose the UIKit style once, never position modal controls. */
export function useMeasuredModalPresentation() {
  const preserve = usePreserveMeasuredModalPresenter();
  const [fullWindow] = useState(() => preserve);
  const modalProps: Pick<
    ModalProps,
    'presentationStyle' | 'supportedOrientations'
  > = {
    presentationStyle: measuredModalStyle(fullWindow),
    supportedOrientations: fullWindow ? fullWindowOrientations : undefined,
  };
  return { fullWindow, modalProps };
}

/** UIKit style is fixed at mount. The active measured host independently owns
 * its close action, including a contained sheet that still spans the axis. */
export function useMeasuredModalClosePlacement(
  gutter: number,
  close = idleClose,
  owner: CompactModalOwner = false,
) {
  const rail = useRetainedMeasuredModalRail(useSafeAreaInsets(), true);
  const { occupiedShort } = useModalCompactActionLane();
  const compact = useOwnedModalCompactClose(
    rail,
    !rail && !occupiedShort,
    close,
    owner,
  );

  const content: ViewStyle | undefined = rail && {
    [rail.side === 'left' ? 'paddingLeft' : 'paddingRight']:
      rail.laneWidth + gutter,
  };
  return {
    rail: rail && { rail, content },
    showCompactClose: compact.show,
    activateCompactClose: compact.activate,
    occupiedShort,
  };
}

type CompactModalOwner = boolean | RailPreservingFullscreenPresentation;
const idleClose = () => {};
const ordinary = { style: 'fullScreen' } as const;
const lateral = { style: 'overFullScreen' } as const;

/** A preserving opening can retain lateral policy, never a compact hit lease.
 * Contained sheets keep their existing independent compact behavior. */
export function useOwnedModalCompactClose(
  rail: ReturnType<typeof useRetainedMeasuredModalRail>,
  unobstructed: boolean,
  close: () => void,
  owner: CompactModalOwner,
  disabled = false,
) {
  const presentation = owner === true ? lateral : owner || ordinary;
  const lane = useMeasuredFullscreenActionLane({
    presentation,
    rail,
    action: close,
    disabled,
  });
  const { geometry, isReadingCurrent, presentationDetached } =
    useNavigationWindowObservation();
  const { epoch, isCurrent } = useContext(NavigationWindowActionAttachment);
  // A real contained reading can use the existing compact affordance even
  // if the outer window has a rail. A lost reading cannot substitute one
  // after this modal has already established a lateral presentation.
  const viewport = geometry?.viewportBounds;
  const contour = geometry?.navigationFrame;
  const lateralAxis =
    geometry &&
    (observedNavigationSide(geometry) ??
      occupiedAttachedShortNavigationEdge(geometry));
  const excludesRail =
    !lateralAxis ||
    (viewport &&
      contour &&
      (viewport.x >= contour.x + contour.width ||
        viewport.x + viewport.width <= contour.x));
  const contained =
    !owner &&
    excludesRail &&
    geometry &&
    viewport &&
    !geometry.hingeObservationPending &&
    !presentationDetached &&
    viewport.width + 1 < geometry.windowBounds.width &&
    viewport.x >= geometry.windowBounds.x - 1 &&
    viewport.x + viewport.width <=
      geometry.windowBounds.x + geometry.windowBounds.width + 1;
  const show = unobstructed && (lane.showCompact || Boolean(contained));
  const active = useRef<(() => boolean) | null>(null);
  const canActivate = () =>
    active.current === canActivate &&
    isCurrent(epoch) &&
    isReadingCurrent(geometry);
  useLayoutEffect(() => {
    active.current = show && !disabled ? canActivate : null;
    return () => {
      active.current = null;
    };
  });
  return {
    show,
    canActivate,
    activate() {
      if (!canActivate()) return;
      if (!owner) return close();
      lane.activateCompact();
    },
  };
}

/** The visible measured rail, unlike the ordinary phone header, dispatches
 * through the native same-window owner. It never adds a second Close button. */
export function MeasuredModalCloseButton({
  measurement: { rail },
  close,
  label,
  testID,
  disabled,
}: {
  measurement: NonNullable<
    ReturnType<typeof useMeasuredModalClosePlacement>['rail']
  >;
  close: () => void;
  label: string;
  testID: string;
  disabled?: boolean;
}) {
  return (
    <View
      pointerEvents="box-none"
      style={[styles.closeRail, styles[rail.side]]}
    >
      <ModalGlassCloseAction
        actionId="page:measured-modal-close"
        close={close}
        disabled={disabled}
        closeAccessibilityLabel={label}
        testID={testID}
        rail={rail}
      />
    </View>
  );
}

/** Physical occupancy disallows compact placement; no action is admitted. */
export function useModalCompactActionLane() {
  const { geometry, attachedWindowID, readingWindowID, presentationDetached } =
    useNavigationWindowObservation();
  const occupiedShort = Boolean(
    geometry &&
    attachedWindowID &&
    readingWindowID === attachedWindowID &&
    !presentationDetached &&
    occupiedAttachedShortNavigationEdge(geometry),
  );
  return {
    measured: Boolean(geometry && !geometry.hingeObservationPending),
    occupiedShort,
    top:
      !occupiedShort &&
      (!geometry ||
        geometry.hingeObservationPending === true ||
        navigationPageActionPlacement(geometry, 'bottom', 'all') === 'header'),
  };
}

const styles = StyleSheet.create({
  closeRail: { position: 'absolute', top: 0, bottom: 0, zIndex: 1 },
  left: { left: 0 },
  right: { right: 0 },
});
