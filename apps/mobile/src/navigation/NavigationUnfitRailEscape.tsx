import { useLayoutEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import {
  MeasuredFloatingActions,
  measuredFloatingActionTarget as target,
} from '../layout/MeasuredFloatingActions';
import type { NavigationGlassAction } from './NavigationGlassSurface';
import type { NavigationContentFrame } from './navigationContentFrame';
import {
  intersect as intersectNavigationRects,
  type NavigationGeometrySnapshot,
} from './navigationGeometry';
import { measuredSafeActionSlot } from './measuredSafeActionSlot';

type EscapeSlot = Readonly<{ left: number; bottom: number }>;

/** Reserve an actual safe touch rectangle beside an unfit rail, not a new
 * top or bottom navigation owner. The root overlay measures its clearance. */
export function navigationUnfitRailSlot(
  geometry: NavigationGeometrySnapshot,
  frame: NavigationContentFrame,
  side: 'left' | 'right',
  keyboardHeight: number,
): EscapeSlot | undefined {
  const window = geometry.windowBounds;
  const keyboard =
    geometry.dockedKeyboardFrame ??
    (keyboardHeight > 0
      ? {
          ...window,
          y: window.y + window.height - keyboardHeight,
          height: keyboardHeight,
        }
      : undefined);
  const available = intersectNavigationRects(
    frame.availableContentFrame,
    geometry.safeAreaFrame,
  );
  if (!available) return;
  // A row can span adjacent unobstructed strips; evaluate the original native
  // blockers, not one arbitrary fragment of their partition.
  return measuredSafeActionSlot(
    { ...frame, availableContentFrame: available },
    side,
    [
      ...geometry.reservedRegions.flatMap(region =>
        region.isActive ? [region.frame] : [],
      ),
      ...(geometry.navigationFrame ? [geometry.navigationFrame] : []),
      ...(geometry.systemTopBarFrame ? [geometry.systemTopBarFrame] : []),
      ...(keyboard ? [keyboard] : []),
    ],
    target,
  );
}

/** The proven single safe slot reuses the original direct controls and the
 * measured pager. There is no new menu, top row or dispatch authority. */
export function NavigationUnfitRailEscape({
  slot,
  actions,
  onAction,
  isCurrent,
}: {
  slot: EscapeSlot;
  actions: readonly NavigationGlassAction[];
  onAction: (id: string) => void;
  isCurrent: () => boolean;
}) {
  const committed = useRef<object | undefined>(undefined);
  const render = {};
  useLayoutEffect(() => {
    committed.current = render;
    return () => {
      if (committed.current === render) committed.current = undefined;
    };
  });
  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.physicalSlot,
        { marginStart: slot.left, marginBottom: slot.bottom },
      ]}
      testID="navigation-unfit-rail-escape"
    >
      <MeasuredFloatingActions
        actions={actions}
        inDock
        pageSize={1}
        position={{ width: target }}
        activate={onAction}
        isCurrent={() => committed.current === render && isCurrent()}
        testID="navigation-unfit-rail-actions"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  // Keep the native physical slot in LTR and RTL alike.
  physicalSlot: { direction: 'ltr', width: target },
});
