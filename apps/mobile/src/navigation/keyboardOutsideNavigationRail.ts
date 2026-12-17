import type { NavigationGeometrySnapshot } from './navigationGeometry';
import {
  hasNavigationDuoGeometry,
  observedNavigationSide,
} from './navigationDuoGeometry';

/** Undefined means no same-window evidence; keep existing keyboard allocation. */
export function keyboardOutsideNavigationRail(
  geometry: NavigationGeometrySnapshot | null,
): true | undefined {
  if (
    !geometry ||
    geometry.hingeObservationPending ||
    !hasNavigationDuoGeometry(geometry)
  )
    return;
  const {
    navigationFrame: rail,
    dockedKeyboardFrame: keyboard,
    windowBounds: window,
  } = geometry;
  if (!rail || !keyboard || !observedNavigationSide(geometry)) return;
  if (
    keyboard.x >= window.x + window.width ||
    keyboard.x + keyboard.width <= window.x ||
    keyboard.y >= window.y + window.height ||
    keyboard.y + keyboard.height <= window.y
  )
    return;
  if (
    keyboard.x + keyboard.width <= rail.x ||
    keyboard.x >= rail.x + rail.width
  )
    return true;
}
