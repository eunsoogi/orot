import { keyboardOutsideNavigationRail } from '../navigation/keyboardOutsideNavigationRail';
import { useNavigationWindowObservation } from '../navigation/NavigationGeometryProvider';
import { useRetainedModalAttachedRail } from '../navigation/useRetainedModalAttachedRail';
import {
  measurePhotoViewerRail,
  type usePhotoViewerRail,
} from './usePhotoViewerRail';

/** Keep only this modal's admitted axis. Reflow its visible height from this
 * window's current keyboard, never the previous window's clearance or view. */
export function useRetainedMeasuredModalRail(
  insets: Parameters<typeof usePhotoViewerRail>[0],
  allowContainedSheet = false,
  scope?: string,
) {
  const { geometry, attachedWindowID, readingWindowID, presentationDetached } =
    useNavigationWindowObservation();
  const attached =
    !presentationDetached && readingWindowID === attachedWindowID;
  const measured = measurePhotoViewerRail(
    attached ? geometry : null,
    insets,
    true,
    allowContainedSheet,
  );
  const held = useRetainedModalAttachedRail(
    attached ? geometry : null,
    measured,
    JSON.stringify([readingWindowID, allowContainedSheet, scope]),
    attachedWindowID,
  );
  if (!held || !geometry) return;
  const axis = held.geometry;
  const placement =
    axis === geometry
      ? held.placement
      : measurePhotoViewerRail(
          {
            ...geometry,
            hasHinge: axis.hasHinge,
            hingeObservationPending: undefined,
            navigationFrame: axis.navigationFrame,
            navigationWidth: axis.navigationWidth,
            navigationSide: axis.navigationSide,
          },
          insets,
          true,
          allowContainedSheet || held.keyboardReflow,
        );
  if (!placement) return;
  return {
    ...placement,
    keyboardClear:
      keyboardOutsideNavigationRail(
        axis,
        geometry.dockedKeyboardFrame ?? null,
      ) === true,
  };
}
