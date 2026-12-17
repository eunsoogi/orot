import { createContext, useLayoutEffect, useRef } from 'react';
import type { NavigationGeometrySnapshot } from './navigationGeometry';
import { pendingAttachedRail } from './pendingAttachedRail';

type Observation<T> = {
  geometry: NavigationGeometrySnapshot;
  placement: NonNullable<T>;
  scope: string | number;
  pending?: NavigationGeometrySnapshot;
};

/** A settled, locally admitted placement may remain visible across one identical
 * pending native sample. An owner change or new local geometry retires it. */
export function useRetainedAttachedRail<T>(
  geometry: NavigationGeometrySnapshot | null,
  measured: T,
  scope: string | number,
) {
  const retained = useRef<Observation<T> | undefined>(undefined);
  const prior = retained.current;
  const settled = geometry?.hingeObservationPending ? undefined : measured;
  const keep =
    prior?.scope === scope &&
    pendingAttachedRail(
      prior.geometry,
      geometry,
      prior.pending !== undefined && prior.pending !== geometry,
    );

  useLayoutEffect(() => {
    if (settled != null && geometry?.attachedRailReceipt) {
      retained.current = { geometry, placement: settled, scope };
    } else if (geometry && prior && keep) {
      retained.current = { ...prior, pending: geometry };
    } else {
      retained.current = undefined;
    }
  }, [geometry, keep, prior, scope, settled]);

  if (settled != null)
    return {
      placement: settled,
      authority: geometry?.attachedRailReceipt ?? unprovenRailAuthority,
    };
  if (prior && keep)
    return {
      placement: prior.placement,
      authority: 'inert:' + prior.geometry.attachedRailReceipt,
    };
}

// A measured placement may remain visible even when its presenter detached.
export const unprovenRailAuthority = 'inert:unproven';
export const isInertRail = (authority?: string) =>
  authority?.startsWith('inert:') === true;

/** The active route viewport lends authority only to its own two rail surfaces. */
export const NavigationViewportRailAuthority = createContext<
  string | undefined
>(undefined);
