import { useNavigationGeometry } from '../navigation/NavigationGeometryProvider';
import { useRetainedAttachedRail } from '../navigation/useRetainedAttachedRail';
import { usePhotoViewerRail } from './usePhotoViewerRail';

/** Local safe-area changes retire modal authority even while the window's
 * ordinary insets and physical rail remain unchanged. */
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
  if (rail) return { ...rail.placement, authority: rail.authority };
}
