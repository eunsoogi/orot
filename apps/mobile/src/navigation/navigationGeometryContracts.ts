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
  readonly attachedRailIsPaged?: true;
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
