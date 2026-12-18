import { keyboardOutsideNavigationRail } from '../navigation/keyboardOutsideNavigationRail';
import { useNavigationWindowObservation } from '../navigation/NavigationGeometryProvider';
import { modalRailContinuity } from '../navigation/modalRailKeyboardReflow';
import { useRetainedAttachedRail } from '../navigation/useRetainedAttachedRail';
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
  const held = useRetainedAttachedRail(
    attached ? geometry : null,
    measured,
    JSON.stringify([readingWindowID, allowContainedSheet, scope]),
    ({ geometry: previous }, incoming) =>
      attachedWindowID ? modalRailContinuity(previous, incoming) : false,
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
          allowContainedSheet,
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
