import { isAttachedRailReceipt } from './pendingAttachedRail';
export interface NavigationGeometryRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface NavigationGeometryInsets {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

export type NavigationReservedRegionKind = 'division' | 'occlusion';

export interface NavigationReservedRegion {
  readonly id: string;
  readonly kind: NavigationReservedRegionKind;
  readonly frame: NavigationGeometryRect;
  readonly margins: NavigationGeometryInsets;
  readonly isActive: boolean;
}

/** Window, viewport and region frames share window coordinates; insets describe the window. */
export interface NavigationGeometryPayload {
  readonly windowBounds: NavigationGeometryRect;
  readonly viewportBounds?: NavigationGeometryRect;
  readonly safeAreaInsets: NavigationGeometryInsets;
  readonly reservedRegionsSupported: boolean;
  readonly reservedRegions: readonly NavigationReservedRegion[];
  /** UIKit hinge identity persists when the folded display has no division region. */
  readonly hasHinge?: boolean;
  readonly hingeObservationPending?: boolean;
  readonly attachedRailReceipt?: string;
  /** Actual mounted side controls, reported after UIKit layout; defaults are used only before measurement. */
  readonly navigationWidth?: number;
  readonly navigationSide?: 'bottom' | 'left' | 'right';
  readonly navigationFrame?: NavigationGeometryRect;
  /** Visible same-scene system status bar; omitted when UIKit prefers a vertical system bar. */
  readonly systemTopBarFrame?: NavigationGeometryRect;
  /** Docked software keyboard overlap converted to this UIWindow's coordinates. */
  readonly dockedKeyboardFrame?: NavigationGeometryRect;
}

export interface NavigationGeometrySnapshot extends NavigationGeometryPayload {
  readonly safeAreaFrame: NavigationGeometryRect;
  readonly usableRegions: readonly NavigationGeometryRect[];
}

function isFiniteRect(rect: NavigationGeometryRect): boolean {
  return (
    Number.isFinite(rect.x) &&
    Number.isFinite(rect.y) &&
    Number.isFinite(rect.width) &&
    Number.isFinite(rect.height) &&
    rect.width >= 0 &&
    rect.height >= 0
  );
}

/** Positive top evidence is a horizontal band across the window center, not a side tile clipped at the top. */
export function navigationSystemTopBarBottom(
  geometry: NavigationGeometrySnapshot | null,
): number | null {
  const frame = geometry?.systemTopBarFrame;
  if (!geometry || !frame || !isFiniteRect(frame)) return null;
  const window = geometry.windowBounds;
  const bottom = frame.y + frame.height;
  const innerLeft = window.x + window.width / 4;
  const innerRight = window.x + (3 * window.width) / 4;
  return frame.height > 0 &&
    frame.width > frame.height &&
    Math.abs(frame.y - window.y) <= 1 &&
    frame.x <= innerLeft &&
    frame.x + frame.width >= innerRight &&
    bottom > window.y &&
    bottom < window.y + window.height
    ? bottom
    : null;
}

function isFiniteInsets(insets: NavigationGeometryInsets): boolean {
  return (
    Number.isFinite(insets.top) &&
    Number.isFinite(insets.right) &&
    Number.isFinite(insets.bottom) &&
    Number.isFinite(insets.left)
  );
}

function isNonNegativeInsets(insets: NavigationGeometryInsets): boolean {
  return (
    isFiniteInsets(insets) &&
    insets.top >= 0 &&
    insets.right >= 0 &&
    insets.bottom >= 0 &&
    insets.left >= 0
  );
}

export function intersect(
  first: NavigationGeometryRect,
  second: NavigationGeometryRect,
): NavigationGeometryRect | null {
  const x = Math.max(first.x, second.x);
  const y = Math.max(first.y, second.y);
  const right = Math.min(first.x + first.width, second.x + second.width);
  const bottom = Math.min(first.y + first.height, second.y + second.height);
  if (right <= x || bottom <= y) return null;
  return { x, y, width: right - x, height: bottom - y };
}

/** Use the native docked frame in window points. A host that already resized
 * consumes that portion of the overlap; only its residual may contract the route. */
export function residualDockedKeyboardHeight(
  viewport: NavigationGeometryRect | undefined,
  keyboard: NavigationGeometryRect | undefined,
): number {
  if (!viewport || !keyboard || !intersect(viewport, keyboard)) return 0;
  return viewport.y + viewport.height - Math.max(viewport.y, keyboard.y);
}

/** Removes one occlusion or division frame while retaining each remaining rectangle. */
function subtractFrame(
  source: NavigationGeometryRect,
  reserved: NavigationGeometryRect,
): NavigationGeometryRect[] {
  const overlap = intersect(source, reserved);
  if (!overlap) return [source];

  const sourceRight = source.x + source.width;
  const sourceBottom = source.y + source.height;
  const overlapRight = overlap.x + overlap.width;
  const overlapBottom = overlap.y + overlap.height;
  return [
    {
      x: source.x,
      y: source.y,
      width: source.width,
      height: overlap.y - source.y,
    },
    {
      x: source.x,
      y: overlapBottom,
      width: source.width,
      height: sourceBottom - overlapBottom,
    },
    {
      x: source.x,
      y: overlap.y,
      width: overlap.x - source.x,
      height: overlap.height,
    },
    {
      x: overlapRight,
      y: overlap.y,
      width: sourceRight - overlapRight,
      height: overlap.height,
    },
  ].filter(rect => rect.width > 0 && rect.height > 0);
}

/** Intersect native bounds, safe edges and UIKit regions, whose frames already include margins. */
export function createNavigationGeometrySnapshot(
  payload: NavigationGeometryPayload,
): NavigationGeometrySnapshot | null {
  if (
    !payload ||
    !isFiniteRect(payload.windowBounds) ||
    payload.windowBounds.width <= 0 ||
    payload.windowBounds.height <= 0 ||
    (payload.viewportBounds !== undefined &&
      !isFiniteRect(payload.viewportBounds)) ||
    !isNonNegativeInsets(payload.safeAreaInsets) ||
    typeof payload.reservedRegionsSupported !== 'boolean' ||
    (payload.navigationSide !== undefined &&
      !['bottom', 'left', 'right'].includes(payload.navigationSide)) ||
    !Array.isArray(payload.reservedRegions) ||
    (payload.hasHinge !== undefined && typeof payload.hasHinge !== 'boolean') ||
    (payload.hingeObservationPending !== undefined &&
      typeof payload.hingeObservationPending !== 'boolean') ||
    !isAttachedRailReceipt(payload.attachedRailReceipt) ||
    (payload.navigationWidth !== undefined &&
      (!Number.isFinite(payload.navigationWidth) ||
        payload.navigationWidth <= 0)) ||
    (payload.navigationFrame !== undefined &&
      !isFiniteRect(payload.navigationFrame)) ||
    (payload.dockedKeyboardFrame !== undefined &&
      !isFiniteRect(payload.dockedKeyboardFrame))
  ) {
    return null;
  }

  const reservedRegions = payload.reservedRegionsSupported
    ? payload.reservedRegions
    : [];
  if (
    reservedRegions.some(
      region =>
        !region ||
        typeof region.id !== 'string' ||
        (region.kind !== 'division' && region.kind !== 'occlusion') ||
        typeof region.isActive !== 'boolean' ||
        !isFiniteRect(region.frame) ||
        !isFiniteInsets(region.margins),
    )
  ) {
    return null;
  }

  const { windowBounds, safeAreaInsets } = payload;
  const safeAreaFrame = {
    x: windowBounds.x + safeAreaInsets.left,
    y: windowBounds.y + safeAreaInsets.top,
    width: Math.max(
      0,
      windowBounds.width - safeAreaInsets.left - safeAreaInsets.right,
    ),
    height: Math.max(
      0,
      windowBounds.height - safeAreaInsets.top - safeAreaInsets.bottom,
    ),
  };

  // A route host may already exclude a safe edge. Clip once in window space,
  // retaining the actual window safe frame for consumers that place custom bars.
  const contentFrame = intersect(
    safeAreaFrame,
    payload.viewportBounds ?? windowBounds,
  );
  let usableRegions = contentFrame ? [contentFrame] : [];
  for (const region of reservedRegions) {
    if (!region.isActive) continue;
    usableRegions = usableRegions.flatMap(rect =>
      subtractFrame(rect, region.frame),
    );
  }
  usableRegions.sort(
    (first, second) => first.y - second.y || first.x - second.x,
  );

  return {
    ...payload,
    reservedRegions,
    safeAreaFrame,
    usableRegions,
  };
}
