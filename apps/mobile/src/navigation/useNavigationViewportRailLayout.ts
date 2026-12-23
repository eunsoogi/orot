import { useContext, useMemo } from 'react';
import { observedNavigationSide } from './navigationDuoGeometry';
import { useNavigationWindowObservation } from './NavigationGeometryProvider';
import { keyboardOutsideNavigationRail } from './keyboardOutsideNavigationRail';
import { pendingAttachedRail } from './pendingAttachedRail';
import type {
  NavigationGeometryRect,
  NavigationGeometrySnapshot,
} from './navigationGeometry';
import {
  BOTTOM_NAVIGATION_ROOT_LAYOUT,
  resolveNavigationRootLayout,
  type NavigationRootLayout,
} from './navigationRootLayout';
import { useRetainedAttachedRail } from './useRetainedAttachedRail';
import { useOwnedNavigationRailReflow } from './useOwnedNavigationRailReflow';
import { NavigationWindowActionAttachment } from './NavigationWindowActionAttachment';

const paintedRailReadings = new WeakMap<
  NavigationRootLayout,
  { reading: NavigationGeometrySnapshot; painted: NavigationGeometrySnapshot }
>();

/** Only the exact layout issued by this still-attached viewport owns the prior reading. */
export function retainedPaintedRailReading(
  layout: NavigationRootLayout,
  reading: NavigationGeometrySnapshot | null,
) {
  const proof = paintedRailReadings.get(layout);
  return proof?.reading === reading ? proof?.painted : undefined;
}

/** Keep the window rail only when its mounted side matches the route's layout
 * and the route viewport has not changed during a pending hinge sample. */
export function useNavigationViewportRailLayout(
  geometry: NavigationGeometrySnapshot | null,
  active: boolean,
  compact: boolean,
  viewportBounds: NavigationGeometryRect | undefined | null,
  routeOwner?: string,
) {
  const {
    readingWindowID,
    attachedWindowID,
    isReadingCurrent,
    readAttachedRailRevision,
  } = useNavigationWindowObservation();
  const { epoch, isCurrent } = useContext(NavigationWindowActionAttachment);
  const ownReading = Boolean(
    active && readingWindowID && attachedWindowID === readingWindowID,
  );
  const attachedSide =
    ownReading &&
    geometry?.attachedRailReceipt &&
    !geometry.hingeObservationPending
      ? observedNavigationSide(geometry)
      : undefined;
  const layout = useMemo(
    () => resolveNavigationRootLayout(geometry, compact, attachedSide),
    [geometry, compact, attachedSide],
  );
  const side = layout.placement === 'right' && (layout.railSide ?? 'right');
  const observedLayout = useMemo(
    () => ({ layout, readingWindowID }),
    [layout, readingWindowID],
  );
  const scope = JSON.stringify([active, compact, viewportBounds]);
  const held = useRetainedAttachedRail(
    geometry,
    active && geometry && side && observedNavigationSide(geometry) === side
      ? observedLayout
      : undefined,
    scope,
    ({ placement: previous, geometry: painted }, incoming) => {
      const before = painted.dockedKeyboardFrame;
      const current = incoming.dockedKeyboardFrame;
      // A live window and its settled rail can certify only a lateral
      // keyboard change. Both measured frames must still clear that rail.
      return Boolean(
        readingWindowID &&
        attachedWindowID === readingWindowID &&
        previous.readingWindowID === readingWindowID &&
        painted.attachedRailReceipt &&
        (incoming.attachedRailReceipt === undefined ||
          incoming.attachedRailReceipt === painted.attachedRailReceipt) &&
        before &&
        current &&
        before.width > 0 &&
        current.width > 0 &&
        before.height > 0 &&
        before.y === current.y &&
        before.height === current.height &&
        keyboardOutsideNavigationRail(painted, before) &&
        keyboardOutsideNavigationRail(painted, current),
      );
    },
  );
  const liveRoute =
    routeOwner && ownReading && isCurrent(epoch) && isReadingCurrent(geometry)
      ? routeOwner
      : undefined;
  const railRevision = readAttachedRailRevision?.();
  const liveRoot = useMemo(
    () =>
      liveRoute && railRevision !== undefined && readAttachedRailRevision
        ? {
            routeOwner: liveRoute,
            epoch,
            railRevision,
            readAttachedRailRevision,
          }
        : undefined,
    [epoch, liveRoute, railRevision, readAttachedRailRevision],
  );
  const reflow = useOwnedNavigationRailReflow({
    geometry,
    layout,
    compact,
    viewportBounds,
    windowID: ownReading ? readingWindowID : undefined,
    liveRoot,
    keepsPendingLayout: Boolean(held),
  });
  const placement =
    reflow ??
    held?.placement.layout ??
    (geometry?.hingeObservationPending
      ? BOTTOM_NAVIGATION_ROOT_LAYOUT
      : layout);
  // The retained layout may outlive a transient frame, but a *new* modal may
  // borrow its opening style only with the same active native attachment.
  const heldPaintedReading =
    active &&
    geometry &&
    held &&
    held.geometry !== geometry &&
    held.geometry.attachedRailReceipt &&
    attachedWindowID &&
    held.placement.readingWindowID === attachedWindowID
      ? geometry
      : undefined;
  const publishedLayout = useMemo(() => {
    // A contracted sidebar is a root layout observation only, not new
    // authority to open a reader or sheet at the old geometry.
    if (reflow || placement.placement !== 'right') return placement;
    const painted = held?.geometry;
    // Paint can be retained during a transition, but capacity in another or
    // detached UIWindow cannot use the last window's physical admission.
    const owned =
      !held ||
      (ownReading &&
        held.placement.readingWindowID === readingWindowID &&
        (geometry?.attachedRailReceipt === undefined ||
          geometry.attachedRailReceipt === painted?.attachedRailReceipt));
    const current =
      placement.physicalRail && !owned
        ? { ...placement, physicalRail: undefined, ownedRailAxis: undefined }
        : placement;
    if (!heldPaintedReading || !painted) return current;
    // The viewport can retain paint through a non-obstructing lateral move,
    // but the existing stricter opening proof still gates new modals.
    const heldModalPresenter = pendingAttachedRail(painted, heldPaintedReading)
      ? heldPaintedReading
      : undefined;
    const published = { ...current, heldModalPresenter };
    if (
      heldPaintedReading.attachedRailReceipt === undefined ||
      heldPaintedReading.attachedRailReceipt === painted.attachedRailReceipt
    ) {
      paintedRailReadings.set(published, {
        reading: heldPaintedReading,
        painted,
      });
    }
    return published;
  }, [
    geometry,
    held,
    heldPaintedReading,
    ownReading,
    placement,
    readingWindowID,
    reflow,
  ]);
  // Never borrow another window's clearance. On the same window, the old
  // rail is only its shape: check the current keyboard, including absence.
  return {
    layout: publishedLayout,
    keyboardClear:
      (held && held.placement.readingWindowID === readingWindowID
        ? keyboardOutsideNavigationRail(
            held.geometry,
            geometry?.dockedKeyboardFrame ?? null,
          )
        : keyboardOutsideNavigationRail(geometry)) === true,
  };
}
