import { useNavigationWindowObservation } from '../navigation/NavigationGeometryProvider';
import { resolveNavigationContentFrame } from '../navigation/navigationContentFrame';
import { occupiedAttachedNavigationEdge } from '../navigation/navigationDuoGeometry';
import type { NavigationGlassAction } from '../navigation/NavigationGlassSurface';
import { BOTTOM_NAVIGATION_ROOT_LAYOUT } from '../navigation/navigationRootLayout';
import {
  floatingModalActionTarget,
  ModalActionRun,
} from './FloatingModalActionHeader';
import { measuredSafeActionSlot } from '../navigation/measuredSafeActionSlot';
import type { ModalShortCloseContentClearance } from './useMeasuredModalShortCloseContent';
import { appSpacing } from './appSpacing';

type Clearance = {
  readonly testID: string;
  readonly contentClearance?: ModalShortCloseContentClearance;
};

/** Preserve the original single Close owner of reader/editor surfaces. */
export function ModalShortRailCloseEscape({
  action,
  onClose,
  ...clearance
}: Clearance & {
  readonly action: NavigationGlassAction;
  readonly onClose: () => void;
}) {
  return (
    <ModalShortRailActionEscape
      {...clearance}
      actions={[action]}
      onAction={onClose}
    />
  );
}

/** A first short contour or a rejected attached host cannot authorize a
 * speculative rail. Recover the existing direct actions only in a verified
 * independent body aperture, keeping close first and preserving the real
 * controls with the existing pager when the whole action run cannot fit. */
export function ModalShortRailActionEscape({
  actions,
  onAction,
  testID,
  contentClearance,
}: Clearance & {
  readonly actions: readonly NavigationGlassAction[];
  readonly onAction: (id: string) => void;
}) {
  const { geometry, attachedWindowID, readingWindowID, presentationDetached } =
    useNavigationWindowObservation();
  const side =
    geometry &&
    attachedWindowID &&
    attachedWindowID === readingWindowID &&
    !presentationDetached
      ? occupiedAttachedNavigationEdge(geometry)
      : undefined;
  const frame =
    side &&
    resolveNavigationContentFrame(geometry, BOTTOM_NAVIGATION_ROOT_LAYOUT);
  const contour = geometry?.navigationFrame;
  const contentIsCurrent = () =>
    !contentClearance || contentClearance.isCurrent();

  if (!geometry || !contour || !side || !frame || !contentIsCurrent())
    return null;
  const occupied = [
    contour,
    ...(contentClearance ? [contentClearance.occupied] : []),
    ...geometry.reservedRegions.flatMap(region =>
      region.isActive ? [region.frame] : [],
    ),
    ...(geometry.dockedKeyboardFrame ? [geometry.dockedKeyboardFrame] : []),
  ];
  for (let count = actions.length; count >= 1; count--) {
    const width =
      count * floatingModalActionTarget + (count - 1) * appSpacing.sm;
    const slot = measuredSafeActionSlot(
      frame,
      side,
      occupied,
      floatingModalActionTarget,
      width,
    );
    if (!slot) continue;
    return (
      <ModalActionRun
        actions={actions}
        onAction={onAction}
        gutter={0}
        fitted={{
          direction: 'ltr',
          start: slot.left,
          bottom: slot.bottom,
          width,
        }}
        pageSize={count}
        isPlacementCurrent={contentIsCurrent}
        testID={testID}
      />
    );
  }
  return null;
}
