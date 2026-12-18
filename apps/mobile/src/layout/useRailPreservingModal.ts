import { useContext, useLayoutEffect, useRef } from 'react';
import {
  useIsNavigationModalPresenterDetached,
  useNavigationGeometry,
} from '../navigation/NavigationGeometryProvider';
import { NavigationRootLayoutContext } from '../navigation/navigationRootLayout';
import { measurePhotoViewerRail } from './usePhotoViewerRail';

const noInsets = { top: 0, bottom: 0 };

/** A full-window Duo overlay must not detach the native rail that proves its
 * window and axis. Keep the original page-sheet behavior on compact phones. */
export const measuredModalStyle = (fullWindow: boolean) =>
  fullWindow ? ('overFullScreen' as const) : ('pageSheet' as const);

/** An open starts from the current presenter only; a nested modal's own
 * geometry reading cannot inherit another sensor's retained placement. */
export function usePreserveMeasuredModalPresenter(
  allowWindowProjection = false,
) {
  const geometry = useNavigationGeometry();
  const presenterDetached = useIsNavigationModalPresenterDetached();
  const layout = useContext(NavigationRootLayoutContext);
  // The last settled frame is retained for display, not a fresh opening after detach.
  // With no native attachment protocol, preserve the established geometry-only mode.
  if (presenterDetached) return false;
  const rail = measurePhotoViewerRail(
    allowWindowProjection && geometry
      ? { ...geometry, viewportBounds: geometry.windowBounds }
      : geometry,
    noInsets,
    allowWindowProjection,
  );
  return (
    rail !== undefined ||
    (geometry !== null &&
      layout.placement === 'right' &&
      layout.heldModalPresenter === geometry)
  );
}

/** Photo and reader surfaces are always full-window. Preserve the presenter
 * only when a rail was measured, and keep UIKit's style fixed until dismissal. */
export function useRailPreservingFullscreen(visible: boolean) {
  const preserve = usePreserveMeasuredModalPresenter();
  const committed = useRef<'fullScreen' | 'overFullScreen' | undefined>(
    undefined,
  );
  const style =
    committed.current ?? (preserve ? 'overFullScreen' : 'fullScreen');

  useLayoutEffect(() => {
    committed.current = visible ? style : undefined;
  }, [visible, style]);

  return style;
}
