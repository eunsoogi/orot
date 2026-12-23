import { useContext, useLayoutEffect, useRef } from 'react';
import { StyleSheet, View, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigationWindowObservation } from '../navigation/NavigationGeometryProvider';
import {
  navigationPageActionPlacement,
  occupiedAttachedShortNavigationEdge,
} from '../navigation/navigationDuoGeometry';
import { NavigationWindowActionAttachment } from '../navigation/NavigationWindowActionAttachment';
import { useRetainedMeasuredModalRail } from './useRetainedMeasuredModalRail';
import {
  ModalGlassCloseAction,
  ModalGlassCloseSurface,
  useModalGlassCloseControl,
} from './ModalGlassCloseAction';
import { useMeasuredFullscreenActionLane } from './useMeasuredFullscreenActionLane';
import { admitContainedModalClose } from './measuredModalCompactAdmission';
import { type RailPreservingFullscreenPresentation } from './useRailPreservingModal';

export {
  fullWindowOrientations,
  MeasuredModalGeometry,
  useMeasuredModalPresentation,
} from './MeasuredModalGeometry';

/** UIKit style is fixed at mount. The active measured host independently owns
 * its close action, including a contained sheet that still spans the axis. */
export function useMeasuredModalClosePlacement(
  gutter: number,
  close = idleClose,
  owner: CompactModalOwner = false,
  target?: MeasuredModalDismissal,
) {
  const rail = useRetainedMeasuredModalRail(useSafeAreaInsets(), true);
  const { occupiedShort } = useModalCompactActionLane();
  const compact = useOwnedModalCompactClose(
    rail,
    !rail && !occupiedShort,
    close,
    owner,
  );

  const dismissal = useMeasuredModalRailDismissal(
    rail,
    close,
    occupiedShort,
    target,
  );
  const content: ViewStyle | undefined = rail && {
    [rail.side === 'left' ? 'paddingLeft' : 'paddingRight']:
      rail.laneWidth + gutter,
  };
  return {
    rail: rail && {
      rail,
      content,
      control: target ? dismissal.control : undefined,
    },
    showCompactClose: compact.show,
    activateCompactClose: compact.activate,
    occupiedShort,
    recoverClose: dismissal.recoverClose,
    activateRailEscape: dismissal.activateRailEscape,
    activateAccessibilityEscape: dismissal.activateAccessibilityEscape,
  };
}

interface MeasuredModalDismissal {
  readonly testID: string;
  readonly label: string;
  readonly allowEscape: boolean;
  readonly actionId?: string;
  readonly disabled?: boolean;
}

/** Readers retain their independently measured body clearance. A qualified
 * occupied rail may yield that existing escape only if its actual host rejects
 * the current plan or the plan cannot fit a whole Close target. */
export function useMeasuredModalRailDismissal(
  rail: ReturnType<typeof useRetainedMeasuredModalRail>,
  close: () => void,
  occupiedShort: boolean,
  target?: MeasuredModalDismissal,
) {
  const control = useModalGlassCloseControl({
    actionId: target?.actionId ?? 'page:measured-modal-close',
    testID: target?.testID ?? 'measured-modal-close',
    closeAccessibilityLabel: target?.label,
    disabled: target?.disabled,
    close,
    rail,
  });
  const recoverClose = Boolean(
    target?.allowEscape &&
    !target.disabled &&
    (rail || occupiedShort) &&
    !control.hasDirectRailClose,
  );
  return {
    control,
    recoverClose,
    activateAccessibilityEscape: control.activateAccessibilityEscape,
    activateRailEscape() {
      if (recoverClose && control.isRailEscapeCurrent()) close();
    },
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
  allowProvenContainment = false,
) {
  const presentation = owner === true ? lateral : owner || ordinary;
  const lane = useMeasuredFullscreenActionLane({
    presentation,
    rail,
    action: close,
    disabled,
  });
  const observation = useNavigationWindowObservation();
  const { geometry, isReadingCurrent } = observation;
  const { epoch, isCurrent } = useContext(NavigationWindowActionAttachment);
  const contained = admitContainedModalClose(
    observation,
    Boolean(owner),
    allowProvenContainment,
  );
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
      if (!owner || contained) return close();
      lane.activateCompact();
    },
  };
}

/** The visible measured rail, unlike the ordinary phone header, dispatches
 * through the native same-window owner. It never adds a second Close button. */
export function MeasuredModalCloseButton({
  measurement: { rail, control },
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
      {control ? (
        <ModalGlassCloseSurface control={control} />
      ) : (
        <ModalGlassCloseAction
          actionId="page:measured-modal-close"
          close={close}
          disabled={disabled}
          closeAccessibilityLabel={label}
          testID={testID}
          rail={rail}
        />
      )}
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
