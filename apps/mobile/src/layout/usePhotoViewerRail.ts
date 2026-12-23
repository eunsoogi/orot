import type {
  NavigationGeometryRect,
  NavigationGeometrySnapshot,
} from '../navigation/navigationGeometry';
import { observedNavigationSide } from '../navigation/navigationDuoGeometry';
import { useNavigationGeometry } from '../navigation/NavigationGeometryProvider';
import {
  navigationSideLane,
  resolveNavigationRootLayout,
} from '../navigation/navigationRootLayout';

type VerticalInsets = { readonly top: number; readonly bottom: number };

interface ModalRailGeometry {
  readonly side: 'left' | 'right';
  readonly ownedAxis?: NavigationGeometryRect;
  readonly edge: number;
  readonly top: number;
  readonly bottom: number;
  readonly height: number;
  readonly controlWidth: number;
  readonly laneWidth: number;
}

/** Resolve the same app sidebar in the modal's own geometry, never its parent route. */
export function usePhotoViewerRail(
  insets: VerticalInsets,
  requireMountedAxis = false,
  allowContainedSheet = false,
) {
  return measurePhotoViewerRail(
    useNavigationGeometry(),
    insets,
    requireMountedAxis,
    allowContainedSheet,
  );
}

export function measurePhotoViewerRail(
  geometry: NavigationGeometrySnapshot | null,
  insets: VerticalInsets,
  requireMountedAxis: boolean,
  allowContainedSheet = false,
): ModalRailGeometry | undefined {
  if (!geometry || geometry.hingeObservationPending) return;
  const { windowBounds: window, viewportBounds: viewport = window } = geometry;
  // A UIKit pageSheet may shorten the visible presentation. Derive the
  // canonical side from the physical window, not the sheet's clipped content.
  const layout = resolveNavigationRootLayout(
    allowContainedSheet ? { ...geometry, viewportBounds: window } : geometry,
  );
  if (layout.placement !== 'right') return;
  // Other consumers retain the full-window admission rule.
  if (
    !allowContainedSheet &&
    (Math.abs(viewport.x - window.x) > 1 ||
      Math.abs(viewport.y - window.y) > 1 ||
      Math.abs(viewport.width - window.width) > 1 ||
      Math.abs(viewport.height - window.height) > 1)
  )
    return;
  const side = layout.railSide ?? 'right';
  const { laneWidth, width } = navigationSideLane(geometry, side);
  const mounted = geometry.navigationFrame;
  // An edge inset is not evidence of a mounted vertical control. Reuse
  // the native frame admission before using its axis in a nested modal.
  const actualInset =
    observedNavigationSide(geometry) === side && mounted
      ? side === 'left'
        ? mounted.x - window.x
        : window.x + window.width - mounted.x - mounted.width
      : undefined;
  const mountedInset =
    actualInset !== undefined &&
    actualInset >= 0 &&
    actualInset + width <= laneWidth + 1
      ? actualInset
      : undefined;
  if (requireMountedAxis && mountedInset === undefined) return;
  const windowEdge = mountedInset ?? layout.railRightInset;
  const trailing = window.x + window.width - viewport.x - viewport.width;
  const inset = side === 'left' ? viewport.x - window.x : trailing;
  const viewportTop = viewport.y - window.y;
  const viewportBottom = window.height - viewportTop - viewport.height;
  // Keep the actual button axis only if this sheet can physically contain it.
  // A centered or otherwise clipped rail keeps the existing reachable dock.
  if (
    allowContainedSheet &&
    (mountedInset === undefined ||
      inset < -1 ||
      windowEdge < inset ||
      viewport.x < window.x - 1 ||
      viewport.x + viewport.width > window.x + window.width + 1 ||
      viewportTop < -1 ||
      viewportBottom < -1 ||
      viewport.width <= laneWidth - inset)
  )
    return;
  const edge = windowEdge - (allowContainedSheet ? inset : 0);
  const measuredHeight = allowContainedSheet ? viewport.height : window.height;
  const keyboard = geometry.dockedKeyboardFrame;
  // A same-window keyboard shortens only the lane it physically overlaps.
  // Keep the full status reservation; controls neither move into covered
  // pixels nor surrender an unobscured opposing rail.
  const overlapsMountedAxis =
    mountedInset !== undefined &&
    mounted &&
    keyboard &&
    keyboard.x < mounted.x + mounted.width &&
    keyboard.x + keyboard.width > mounted.x &&
    keyboard.y < viewport.y + measuredHeight &&
    keyboard.y + keyboard.height > viewport.y;
  const height = overlapsMountedAxis
    ? Math.max(0, keyboard.y - viewport.y)
    : measuredHeight;
  const top = Math.max(
    insets.top,
    layout.railTopInset - (allowContainedSheet ? viewportTop : 0),
  );
  const bottom = Math.max(
    insets.bottom,
    layout.railBottomInset - (allowContainedSheet ? viewportBottom : 0),
  );
  // Axis admission is independent of action capacity. A keyboard can cover
  // every remaining slot without moving the owned rail to the header.
  return {
    side,
    ...(mountedInset === undefined ? {} : { ownedAxis: mounted }),
    edge,
    top,
    bottom,
    height,
    controlWidth: width + edge,
    laneWidth: laneWidth - (allowContainedSheet ? inset : 0),
  };
}

/** Give modal glass controls the same measured rail coordinate space. */
export function modalGlassRailProps(
  rail: ReturnType<typeof usePhotoViewerRail>,
) {
  return {
    layoutMode: rail?.side ?? ('bottom' as const),
    railTopInset: rail?.top,
    railBottomInset: rail?.bottom,
    railRightInset: rail?.edge,
    railAvailableHeight: rail?.height,
  };
}
