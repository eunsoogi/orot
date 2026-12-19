import { useContext, useState, type ReactNode } from 'react';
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
  observedAttachedShortNavigationEdge,
} from '../navigation/navigationDuoGeometry';
import { useRetainedMeasuredModalRail } from './useRetainedMeasuredModalRail';
import { ModalGlassCloseAction } from './ModalGlassCloseAction';
import {
  measuredModalStyle,
  usePreserveMeasuredModalPresenter,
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
export function useMeasuredModalClosePlacement(gutter: number) {
  const rail = useRetainedMeasuredModalRail(useSafeAreaInsets(), true);
  const { occupiedShort } = useModalCompactActionLane();
  const content: ViewStyle | undefined = rail && {
    [rail.side === 'left' ? 'paddingLeft' : 'paddingRight']:
      rail.laneWidth + gutter,
  };
  return {
    rail: rail && { rail, content },
    showCompactClose: !rail && !occupiedShort,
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

/** A current short contour can rule out a compact action without admitting
 * a new side or control. Dismissal stays available through the modal itself. */
export function useModalCompactActionLane() {
  const { geometry, attachedWindowID, readingWindowID, presentationDetached } =
    useNavigationWindowObservation();
  const occupiedShort = Boolean(
    geometry &&
    attachedWindowID &&
    readingWindowID === attachedWindowID &&
    !presentationDetached &&
    observedAttachedShortNavigationEdge(geometry),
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
