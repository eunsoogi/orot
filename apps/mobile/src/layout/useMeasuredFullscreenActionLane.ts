import { useContext, useLayoutEffect, useRef } from 'react';
import type { NavigationGeometryRect } from '../navigation/navigationGeometry';
import { useNavigationWindowObservation } from '../navigation/NavigationGeometryProvider';
import { NavigationWindowActionAttachment } from '../navigation/NavigationWindowActionAttachment';
import { sameFrame } from '../navigation/navigationViewportMeasurement';
import {
  occupiedAttachedShortNavigationEdge,
  observedNavigationSide,
} from '../navigation/navigationDuoGeometry';
import type {
  PassiveFullscreenRailLane,
  RailPreservingFullscreenPresentation,
} from './useRailPreservingModal';

type Rail = Pick<PassiveFullscreenRailLane, 'side' | 'laneWidth'>;
type PriorLane =
  | { kind: 'compact' }
  | { kind: 'lateral'; passiveRail?: PassiveFullscreenRailLane };

function compatibleFootprint(
  footprint: PassiveFullscreenRailLane | undefined,
  windowID: string | undefined,
  bounds: NavigationGeometryRect | undefined,
) {
  if (
    footprint &&
    (!windowID || !footprint.windowID || footprint.windowID === windowID) &&
    (!bounds || sameFrame(footprint.windowBounds, bounds))
  )
    return footprint;
}

/** The child must settle its own side. A preserving presenter contributes only
 * a passive body footprint while waiting, not a top action or a button lease. */
export function useMeasuredFullscreenActionLane({
  presentation,
  rail,
  action,
  disabled,
}: {
  readonly presentation: RailPreservingFullscreenPresentation;
  readonly rail?: Rail;
  readonly action: () => void;
  readonly disabled: boolean;
}) {
  const { geometry, attachedWindowID, readingWindowID, presentationDetached } =
    useNavigationWindowObservation();
  const { epoch, isCurrent } = useContext(NavigationWindowActionAttachment);
  const prior = useRef<PriorLane | undefined>(undefined);
  const active = useRef<(() => void) | null>(null);
  const current =
    geometry &&
    attachedWindowID &&
    readingWindowID === attachedWindowID &&
    !presentationDetached &&
    isCurrent(epoch)
      ? geometry
      : null;
  const compactObserved = Boolean(
    current &&
    !current.hingeObservationPending &&
    current.navigationSide !== 'left' &&
    current.navigationSide !== 'right' &&
    (current.hasHinge === false || current.navigationSide === 'bottom'),
  );
  const observedSide =
    current &&
    (observedNavigationSide(current) ??
      occupiedAttachedShortNavigationEdge(current));
  const priorLane = prior.current;
  const lastFootprint =
    priorLane?.kind === 'lateral' ? priorLane.passiveRail : undefined;
  const expectsRail =
    presentation.style === 'overFullScreen' ||
    priorLane?.kind === 'lateral' ||
    Boolean(observedSide);
  const showCompact = !rail && (!expectsRail || compactObserved);
  const previousFootprint = compatibleFootprint(
    priorLane ? lastFootprint : presentation.passiveRail,
    readingWindowID,
    geometry?.windowBounds,
  );
  const passive =
    rail ||
    showCompact ||
    (observedSide && previousFootprint?.side !== observedSide)
      ? undefined
      : previousFootprint;
  useLayoutEffect(() => {
    if (rail && geometry)
      prior.current = {
        kind: 'lateral',
        passiveRail: {
          ...rail,
          windowID: readingWindowID,
          windowBounds: geometry.windowBounds,
        },
      };
    else if (compactObserved) prior.current = { kind: 'compact' };
    // A measured side may exclude every action or precede body layout. Keep
    // only that denial during a detach, never a lease or a fabricated width.
    else if (observedSide)
      prior.current = { kind: 'lateral', passiveRail: passive };
  }, [rail, compactObserved, readingWindowID, geometry, observedSide, passive]);
  const activateCompact = () => {
    if (active.current !== activateCompact || !isCurrent(epoch)) return;
    action();
  };
  useLayoutEffect(() => {
    active.current = showCompact && !disabled ? activateCompact : null;
    return () => {
      active.current = null;
    };
  });
  return { showCompact, passive, activateCompact };
}
