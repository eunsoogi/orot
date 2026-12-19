import type {
  NavigationGeometryRect,
  NavigationGeometrySnapshot,
} from './navigationGeometry';
import {
  hasNavigationDuoGeometry,
  observedNavigationSide,
} from './navigationDuoGeometry';

/** Undefined means no same-window evidence; keep existing keyboard allocation. */
export function keyboardOutsideNavigationRail(
  geometry: NavigationGeometrySnapshot | null,
  currentKeyboard:
    NavigationGeometryRect | null | undefined = geometry?.dockedKeyboardFrame,
): true | undefined {
  if (
    !geometry ||
    geometry.hingeObservationPending ||
    !hasNavigationDuoGeometry(geometry)
  )
    return;
  const { navigationFrame: rail, windowBounds: window } = geometry;
  const keyboard = currentKeyboard;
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
