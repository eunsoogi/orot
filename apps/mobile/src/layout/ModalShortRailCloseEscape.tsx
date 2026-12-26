import { useLayoutEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { useNavigationWindowObservation } from '../navigation/NavigationGeometryProvider';
import { resolveNavigationContentFrame } from '../navigation/navigationContentFrame';
import {
  occupiedAttachedNavigationEdge,
  observedAttachedShortNavigationEdge,
} from '../navigation/navigationDuoGeometry';
import type { NavigationGeometryRect } from '../navigation/navigationGeometry';
import type { NavigationGlassAction } from '../navigation/NavigationGlassSurface';
import { BOTTOM_NAVIGATION_ROOT_LAYOUT } from '../navigation/navigationRootLayout';
import { topActionTarget } from './floatingTopActionGeometry';
import { MeasuredEscapeActions } from '../navigation/MeasuredEscapeActions';
import { GlassIconButton } from './GlassIconButton';
import { modalShortRailCloseSlot } from './modalShortRailCloseSlot';
import type { ModalShortCloseContentClearance } from './useMeasuredModalShortCloseContent';

/** A first short contour cannot authorize a rail. Offer only Close at a
 * verified free point of the still-attached full-screen modal. */
export function ModalShortRailCloseEscape({
  action,
  onClose,
  testID,
  contentClearance,
  ownedSide,
  ownedAxis,
  actions,
  onAction,
}: {
  readonly action: NavigationGlassAction;
  readonly onClose: () => void;
  readonly testID: string;
  readonly contentClearance?: ModalShortCloseContentClearance;
  readonly ownedSide?: 'left' | 'right';
  readonly ownedAxis?: NavigationGeometryRect;
  readonly actions?: readonly NavigationGlassAction[];
  readonly onAction?: (id: string) => void;
}) {
  const {
    geometry,
    attachedWindowID,
    readingWindowID,
    presentationDetached,
    isReadingCurrent,
  } = useNavigationWindowObservation();
  const side =
    geometry &&
    attachedWindowID &&
    attachedWindowID === readingWindowID &&
    !presentationDetached
      ? ownedSide &&
        (occupiedAttachedNavigationEdge(geometry) === ownedSide ||
          (ownedAxis &&
            geometry.navigationSide === undefined &&
            !geometry.navigationFrame))
        ? ownedSide
        : observedAttachedShortNavigationEdge(geometry)
      : undefined;
  const frame =
    side &&
    resolveNavigationContentFrame(geometry, BOTTOM_NAVIGATION_ROOT_LAYOUT);
  const contour =
    geometry?.navigationFrame ?? (side === ownedSide ? ownedAxis : undefined);
  const contentIsCurrent = () =>
    !contentClearance || contentClearance.isCurrent();
  const slot =
    geometry && contour && side && frame && contentIsCurrent()
      ? modalShortRailCloseSlot(
          frame,
          side,
          [
            contour,
            ...(contentClearance ? [contentClearance.occupied] : []),
            ...geometry.reservedRegions.flatMap(region =>
              region.isActive ? [region.frame] : [],
            ),
            ...(geometry.dockedKeyboardFrame
              ? [geometry.dockedKeyboardFrame]
              : []),
          ],
          topActionTarget,
        )
      : undefined;
  const committed = useRef<(() => void) | undefined>(undefined);
  const isOwnerCurrent = () =>
    Boolean(
      geometry &&
      committed.current === activate &&
      isReadingCurrent(geometry) &&
      contentIsCurrent(),
    );
  const activate = () => {
    if (
      geometry &&
      committed.current === activate &&
      isReadingCurrent(geometry) &&
      contentIsCurrent()
    )
      onClose();
  };
  useLayoutEffect(() => {
    committed.current = slot ? activate : undefined;
    return () => {
      committed.current = undefined;
    };
  });
  if (!slot) return null;
  return (
    <View
      pointerEvents="box-none"
      style={[styles.slot, { start: slot.left, bottom: slot.bottom }]}
      testID={testID}
    >
      {ownedSide && actions?.length && onAction ? (
        <MeasuredEscapeActions
          actions={actions}
          activate={onAction}
          isCurrent={isOwnerCurrent}
          testID={testID + '-actions'}
        />
      ) : (
        <GlassIconButton
          symbolName={action.systemImageName ?? 'xmark'}
          navigationAction={action}
          accessibilityLabel={action.accessibilityLabel}
          onPress={activate}
          style={styles.target}
          testID={action.testID}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  // Start is explicitly physical so RTL's automatic left/right swap cannot move it into an occlusion.
  slot: { position: 'absolute', direction: 'ltr', zIndex: 2 },
  target: {
    width: topActionTarget,
    height: topActionTarget,
  },
});
