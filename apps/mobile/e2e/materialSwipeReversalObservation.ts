import type { ContextType } from 'react';
import type { MaterialSwipeInputObservation } from '../src/layout/materialSwipeInputObservation';

const syntheticRow =
  'generated-report-swipe-summary:synthetic-routes-possibilities';
type Observe = NonNullable<ContextType<typeof MaterialSwipeInputObservation>>;
export type MaterialSwipeRelease = {
  readonly pull: number;
  readonly heldReturn: number;
  readonly releaseX: number;
  readonly releaseY: number;
};

/** Report only a released single contact on the synthetic row, with no event or record payload. */
export function observeMaterialSwipeReversal(
  report: (release: MaterialSwipeRelease) => void,
): Observe {
  let reported = false;
  let path:
    { contact: number; leftmost: number; heldReturn: number } | undefined;
  return (row, phase, event, { dx, dy }, wasOpen) => {
    if (reported || row !== syntheticRow) return;
    const { touches, changedTouches } = event.nativeEvent;
    const contact =
      changedTouches.length === 1 ? changedTouches[0]?.identifier : undefined;
    if (phase === 'grant') {
      path =
        wasOpen && typeof contact !== 'undefined' && touches.length === 1
          ? { contact, leftmost: 0, heldReturn: 0 }
          : undefined;
      return;
    }
    if (
      !path ||
      contact !== path.contact ||
      phase === 'terminate' ||
      touches.length !== (phase === 'release' ? 0 : 1)
    ) {
      path = undefined;
      return;
    }
    if (phase === 'move') {
      // Measure the held return from the furthest left sample. A new low
      // starts a fresh return, and the release itself cannot add distance.
      if (dx < path.leftmost) {
        path.leftmost = dx;
        path.heldReturn = 0;
      } else if (path.leftmost <= -48) {
        path.heldReturn = Math.max(path.heldReturn, dx - path.leftmost);
      }
      return;
    }

    const pull = -path.leftmost;
    const { heldReturn } = path;
    path = undefined;
    // Include the near-origin release that the old net-offset test rejected.
    if (
      pull >= 48 &&
      heldReturn >= 36 &&
      pull + dx >= 36 &&
      Math.abs(dy) <= 12 &&
      Math.abs(dx) <= Math.abs(dy)
    ) {
      reported = true;
      report({ pull, heldReturn, releaseX: dx, releaseY: dy });
    }
  };
}
