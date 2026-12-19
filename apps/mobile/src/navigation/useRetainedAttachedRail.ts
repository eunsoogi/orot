import { createContext, useLayoutEffect, useRef } from 'react';
import type { NavigationGeometrySnapshot } from './navigationGeometry';
import {
  pendingAttachedRail,
  type PendingRailKeyboardContinuity,
} from './pendingAttachedRail';

type Observation<T> = {
  geometry: NavigationGeometrySnapshot;
  placement: NonNullable<T>;
  scope: string | number;
};

/** Only the settled layout is retained. The actual button's native host and
 * the active route/sheet own dispatch independently of these measurements. */
export function useRetainedAttachedRail<T>(
  geometry: NavigationGeometrySnapshot | null,
  measured: T,
  scope: string | number,
  proveKeyboardContinuity?: (
    prior: Observation<T>,
    incoming: NavigationGeometrySnapshot,
  ) => PendingRailKeyboardContinuity,
) {
  const retained = useRef<Observation<T> | undefined>(undefined);
  const prior = retained.current;
  const settled = geometry?.hingeObservationPending ? undefined : measured;
  const keep =
    prior?.scope === scope &&
    pendingAttachedRail(
      prior.geometry,
      geometry,
      geometry ? (proveKeyboardContinuity?.(prior, geometry) ?? false) : false,
    );

  useLayoutEffect(() => {
    if (settled != null && geometry)
      retained.current = { geometry, placement: settled, scope };
    else if (!keep) retained.current = undefined;
  }, [geometry, keep, prior, scope, settled]);

  if (settled != null && geometry) return { placement: settled, geometry };
  if (prior && keep)
    return { placement: prior.placement, geometry: prior.geometry };
}

/** The registered viewport can prove keyboard clearance across sensor gaps. */
export const ViewportRailKeyboardClear = createContext<boolean | undefined>(
  undefined,
);
