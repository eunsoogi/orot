import { useLayoutEffect, useRef } from 'react';
import {
  modalRailContinuity,
  modalRailKeyboardRelease,
} from './modalRailKeyboardReflow';
import type { NavigationGeometrySnapshot } from './navigationGeometry';
import { sameFrame } from './navigationViewportMeasurement';
import { useRetainedAttachedRail } from './useRetainedAttachedRail';

type KeyboardClip = {
  owner: string;
  axis: NavigationGeometrySnapshot;
  reading: NavigationGeometrySnapshot;
};

/** A still-mounted modal can outlive the keyboard notification before UIKit
 * reports the expanded rail and viewport. This does not admit a new axis. */
export function useRetainedModalAttachedRail<T>(
  geometry: NavigationGeometrySnapshot | null,
  measured: T,
  scope: string,
  windowID?: string,
) {
  const keyboardClip = useRef<KeyboardClip | null>(null);
  const owner = windowID ? JSON.stringify([windowID, scope]) : undefined;
  const clip = keyboardClip.current;
  const contracted = (axis: NavigationGeometrySnapshot) =>
    clip && clip.owner === owner && clip.axis === axis
      ? clip.reading
      : undefined;
  const continuity = (
    axis: NavigationGeometrySnapshot,
    reading: NavigationGeometrySnapshot,
  ) =>
    owner && modalRailKeyboardRelease(axis, contracted(axis), reading)
      ? 'modal-keyboard-release'
      : owner
        ? modalRailContinuity(axis, reading)
        : false;
  const held = useRetainedAttachedRail(
    geometry,
    measured,
    scope,
    ({ geometry: axis }, reading) => continuity(axis, reading),
  );
  const axis = held?.geometry;
  const reflow =
    axis && geometry && axis !== geometry && continuity(axis, geometry);
  useLayoutEffect(() => {
    if (!owner || !geometry || !axis || !reflow) {
      keyboardClip.current = null;
    } else if (geometry.dockedKeyboardFrame) {
      const prior = keyboardClip.current;
      const older = prior?.reading;
      // A temporary frame omission does not retire a positively measured
      // short contour if the exact same keyboard and clip are still present.
      if (
        geometry.navigationFrame ||
        !prior ||
        !older?.navigationFrame ||
        prior.owner !== owner ||
        prior.axis !== axis ||
        !older.dockedKeyboardFrame ||
        !sameFrame(older.dockedKeyboardFrame, geometry.dockedKeyboardFrame) ||
        !sameFrame(
          older.viewportBounds ?? older.windowBounds,
          geometry.viewportBounds ?? geometry.windowBounds,
        )
      )
        keyboardClip.current = { owner, axis, reading: geometry };
    }
  }, [axis, geometry, owner, reflow]);
  if (held) return { ...held, keyboardReflow: Boolean(reflow) };
}
