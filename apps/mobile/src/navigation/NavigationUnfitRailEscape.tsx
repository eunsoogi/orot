import { StyleSheet, View } from 'react-native';
import { MeasuredEscapeActions } from './MeasuredEscapeActions';
import { NAVIGATION_MINIMUM_ACTION_TARGET as target } from './navigationLayout';
import type { NavigationGlassAction } from './NavigationGlassSurface';
import type { NavigationContentFrame } from './navigationContentFrame';
import { type NavigationGeometrySnapshot } from './navigationGeometry';
import { modalShortRailCloseSlot } from '../layout/modalShortRailCloseSlot';
import { useCommittedWindowAction } from './NavigationWindowActionAttachment';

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
  const content = frame.availableContentFrame;
  const safe = geometry.safeAreaFrame;
  const left = Math.max(content.x, safe.x);
  const top = Math.max(content.y, safe.y);
  const width = Math.min(content.x + content.width, safe.x + safe.width) - left;
  const height =
    Math.min(content.y + content.height, safe.y + safe.height) - top;
  if (width <= 0 || height <= 0) return;
  const available = { x: left, y: top, width, height };
  // A row can span adjacent unobstructed strips; evaluate the original native
  // blockers, not one arbitrary fragment of their partition.
  return modalShortRailCloseSlot(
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
  owner,
}: {
  slot: EscapeSlot;
  actions: readonly NavigationGlassAction[];
  onAction: (id: string) => void;
  isCurrent: () => boolean;
  owner?: string;
}) {
  const committed = useCommittedWindowAction();
  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.physicalSlot,
        { marginStart: slot.left, marginBottom: slot.bottom },
      ]}
      testID="navigation-unfit-rail-escape"
    >
      <MeasuredEscapeActions
        actions={actions}
        owner={owner}
        activate={onAction}
        isCurrent={() => committed() && isCurrent()}
        testID="navigation-unfit-rail-actions"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  // Keep the native physical slot in LTR and RTL alike.
  physicalSlot: { direction: 'ltr', width: target },
});
