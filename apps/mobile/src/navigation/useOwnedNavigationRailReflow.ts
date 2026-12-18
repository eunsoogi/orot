import { useLayoutEffect, useMemo, useRef } from 'react';
import type {
  NavigationGeometryRect,
  NavigationGeometrySnapshot,
} from './navigationGeometry';
import {
  resolveNavigationRootLayout,
  type NavigationRootLayout,
  type RightNavigationRootLayout,
} from './navigationRootLayout';
import {
  isRestoringSidebarFromKeyboard,
  isRetainedSidebarContraction,
  isSameOrKeyboardClippedRailViewport,
} from './retainedSidebarContraction';

type RootRailOwner = {
  reading: NavigationGeometrySnapshot;
  layout: RightNavigationRootLayout;
  windowID: string;
  compact: boolean;
  viewport?: NavigationGeometryRect | null;
  contraction?: NavigationGeometrySnapshot;
};

type Reading = {
  geometry: NavigationGeometrySnapshot | null;
  layout: NavigationRootLayout;
  compact: boolean;
  viewportBounds?: NavigationGeometryRect | null;
  windowID?: string;
  keepsPendingLayout: boolean;
};

/** The owner ledger is local to the mounted route viewport. Its temporary
 * geometry may place known controls, but never grants a modal opening lease. */
export function useOwnedNavigationRailReflow({
  geometry,
  layout,
  compact,
  viewportBounds,
  windowID,
  keepsPendingLayout,
}: Reading) {
  const settled = useRef<RootRailOwner | null>(null);
  const last = settled.current;
  const owner =
    last && last.windowID === windowID && last.compact === compact
      ? last
      : null;
  const contraction =
    owner &&
    geometry &&
    isRetainedSidebarContraction(owner.reading, geometry) &&
    isSameOrKeyboardClippedRailViewport(
      owner.viewport,
      viewportBounds,
      geometry,
    );
  const restoring =
    owner?.contraction &&
    geometry &&
    isRestoringSidebarFromKeyboard(
      owner.reading,
      owner.contraction,
      geometry,
    ) &&
    isSameOrKeyboardClippedRailViewport(
      owner.viewport,
      viewportBounds,
      owner.contraction,
    );
  const retained = contraction || restoring ? owner : null;
  const reflow = useMemo(() => {
    if (!retained || !geometry) return;
    const { navigationSide, navigationWidth, navigationFrame } =
      retained.reading;
    return resolveNavigationRootLayout(
      { ...geometry, navigationSide, navigationWidth, navigationFrame },
      compact,
      retained.layout.railSide ?? 'right',
    );
  }, [compact, geometry, retained]);
  useLayoutEffect(() => {
    if (
      windowID &&
      geometry &&
      layout.placement === 'right' &&
      layout.physicalRail
    )
      settled.current = {
        reading: geometry,
        windowID,
        layout,
        compact,
        viewport: viewportBounds,
      };
    else if (contraction && owner && geometry) {
      // Preserve the last positively admitted short contour across an
      // intervening frame omission; native can re-send it on dismissal.
      if (geometry.navigationFrame || !owner.contraction?.navigationFrame)
        settled.current = { ...owner, contraction: geometry };
    } else if (!owner || (!restoring && !keepsPendingLayout))
      settled.current = null;
  }, [
    compact,
    contraction,
    geometry,
    keepsPendingLayout,
    layout,
    owner,
    restoring,
    viewportBounds,
    windowID,
  ]);
  return reflow;
}
