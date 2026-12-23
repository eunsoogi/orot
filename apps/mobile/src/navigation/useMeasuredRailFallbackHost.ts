import {
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
} from 'react';
import type { View } from 'react-native';
import { useNavigationWindowObservation } from './NavigationGeometryProvider';
import { NavigationWindowActionAttachment } from './NavigationWindowActionAttachment';
import { measuredRailClipInHost } from './navigationMeasuredActionGeometry';
import { sameFrame } from './navigationViewportMeasurement';
import type { NavigationScrollRailPlan } from './useMeasuredScrollRail';
import type { NavigationGeometryRect } from './navigationGeometry';

/** React has no UIKit portal. Place the same window clip only inside its actual,
 * currently attached host, by subtracting the host's measured window origin. */
export function useMeasuredRailFallbackHost(
  plan: NavigationScrollRailPlan | undefined,
) {
  const observation = useNavigationWindowObservation();
  const { geometry, attachedWindowID, readingWindowID } = observation;
  const { epoch, isCurrent } = useContext(NavigationWindowActionAttachment);
  const owner = useMemo(
    () => ({ geometry, epoch, identity: plan?.identity }),
    [geometry, epoch, plan?.identity],
  );
  const host = useRef<ComponentRef<typeof View>>(null);
  const committed = useRef<typeof owner | undefined>(undefined);
  const request = useRef(0);
  const liveProof = useRef<
    { owner: typeof owner; frame?: NavigationGeometryRect } | undefined
  >(undefined);
  const [proof, setProof] = useState<{
    owner: typeof owner;
    frame?: NavigationGeometryRect;
  }>();
  const owns = () =>
    committed.current === owner &&
    Boolean(
      geometry &&
      attachedWindowID &&
      attachedWindowID === readingWindowID &&
      !observation.presentationDetached &&
      isCurrent(epoch) &&
      observation.isReadingCurrent(geometry),
    );
  const measure = () => {
    const currentHost = host.current;
    if (!plan || !currentHost || !owns()) return;
    const read = ++request.current;
    const previous = liveProof.current;
    liveProof.current = undefined;
    currentHost.measureInWindow((x, y, width, height) => {
      if (read !== request.current || host.current !== currentHost || !owns())
        return;
      const frame = measuredRailClipInHost(plan.clip, { x, y, width, height });
      const next =
        previous?.owner === owner &&
        (!frame
          ? !previous.frame
          : previous.frame && sameFrame(previous.frame, frame))
          ? previous
          : { owner, frame };
      liveProof.current = next;
      setProof(next);
    });
  };
  // Ancestor translation also moves the host: refresh after a commit, not just its own layout event.
  useLayoutEffect(() => {
    committed.current = owner;
    measure();
    return () => {
      committed.current = undefined;
    };
  });
  const clip = proof?.owner === owner ? proof.frame : undefined;
  return {
    host,
    clip,
    rejected: proof?.owner === owner && !proof.frame,
    isRejected: () =>
      Boolean(
        owns() &&
        proof?.owner === owner &&
        !proof.frame &&
        liveProof.current === proof,
      ),
    measure,
    isCurrent: () => Boolean(clip && owns() && liveProof.current === proof),
  };
}
