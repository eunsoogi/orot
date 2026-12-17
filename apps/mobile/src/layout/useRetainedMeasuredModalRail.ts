import { keyboardOutsideNavigationRail } from '../navigation/keyboardOutsideNavigationRail';
import { useNavigationGeometry } from '../navigation/NavigationGeometryProvider';
import { useRetainedAttachedRail } from '../navigation/useRetainedAttachedRail';
import { usePhotoViewerRail } from './usePhotoViewerRail';

/** Keep only this modal's admitted placement and exact keyboard clearance. */
export function useRetainedMeasuredModalRail(
  insets: Parameters<typeof usePhotoViewerRail>[0],
  allowContainedSheet = false,
  scope?: string,
) {
  const geometry = useNavigationGeometry();
  const measured = usePhotoViewerRail(insets, true, allowContainedSheet);
  const rail = useRetainedAttachedRail(
    geometry,
    measured,
    JSON.stringify([insets.top, insets.bottom, scope]),
  );
  if (rail)
    return {
      ...rail.placement,
      keyboardClear: keyboardOutsideNavigationRail(rail.geometry) === true,
    };
}
