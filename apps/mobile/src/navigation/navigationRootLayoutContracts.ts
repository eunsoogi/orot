import type { RetainedRailActivation } from './NavigationWindowActionAttachment';
import type {
  NavigationGeometrySnapshot,
  NavigationGeometryRect,
} from './navigationGeometry';

export interface BottomNavigationRootLayout {
  readonly placement: 'bottom';
  readonly reservedRightWidth: 0;
}
export interface RightNavigationRootLayout {
  readonly placement: 'right';
  readonly reservedRightWidth: number;
  readonly contentWidth: number;
  /** Legacy placement discriminator stays stable; side identifies the observed system edge. */
  readonly railSide?: 'left' | 'right';
  /** Measured in the currently attached native window; capacity never revokes ownership. */
  readonly physicalRail?: true;
  readonly ownedRailAxis?: NavigationGeometryRect;
  readonly retainedRailActivation?: RetainedRailActivation;
  /** The exact unresolved reading in an active, still-attached viewport. */
  readonly heldModalPresenter?: NavigationGeometrySnapshot;
  readonly reservedLeftWidth?: number;
  readonly railWidth?: number;
  readonly windowHeight: number;
  readonly railTopInset: number;
  readonly railBottomInset: number;
  readonly railRightInset: number;
  /** Keeps route content clear of the system edge without treating the rail as bottom flow. */
  readonly systemBottomInset: number;
}
export type NavigationRootLayout =
  BottomNavigationRootLayout | RightNavigationRootLayout;
