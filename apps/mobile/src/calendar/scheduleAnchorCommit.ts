import { Platform } from 'react-native';

export type ScheduleAnchorCommit = {
  index: number;
  generation: number;
  offset: number;
};

/** The packaged iOS Fabric provider owns this marker; older/non-Fabric hosts
 * retain one normal list correction rather than asking for an unknown view. */
export const nativeScheduleAnchorAvailable = () =>
  Platform.OS === 'ios' &&
  (globalThis as { nativeFabricUIManager?: unknown }).nativeFabricUIManager !=
    null;

/** A detached virtualized row cannot emit a receipt. Bound recovery to the
 * latest committed layout; a late receipt cannot replay or overwrite it. */
export function createScheduleAnchorCommitHandoff(
  normalScroll: (offset: number, height: number) => void,
  publish: (offset: number, height: number) => void,
) {
  let pending: (ScheduleAnchorCommit & { height: number }) | null = null;
  let observedY: number | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const clear = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    pending = null;
    observedY = null;
  };
  return {
    stage(sample: ScheduleAnchorCommit, height: number) {
      pending = { ...sample, height };
      observedY = null;
      // Do not restart the deadline for each newer frame. An absent/stale
      // marker must not defer positional recovery until the user lifts.
      timer ??= setTimeout(() => {
        const latest = pending;
        const alreadyAtTarget = observedY;
        clear();
        if (!latest) return;
        if (alreadyAtTarget !== null) publish(alreadyAtTarget, latest.height);
        else normalScroll(latest.offset, latest.height);
      }, 64);
    },
    observeOffset(y: number) {
      // A stock delegate event confirms the physical position only. It is
      // not a ticket for a generation, but avoids correcting an offset that
      // already arrived when the separate receipt is delayed.
      if (pending && Number.isFinite(y))
        observedY = Math.abs(pending.offset - y) <= 1 ? y : null;
    },
    settled(generation: number, y: number) {
      if (pending?.generation !== generation || !Number.isFinite(y)) return;
      const { height } = pending;
      clear();
      publish(y, height);
    },
    clear,
  };
}
