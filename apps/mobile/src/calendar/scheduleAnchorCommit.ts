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

// Bound queued receipt identities independently of a long or stalled gesture.
const maxIssuedSamples = 16;

/** A detached virtualized row cannot emit a receipt. Bound recovery to the
 * latest committed layout; a late receipt cannot replay or overwrite it. */

export function createScheduleAnchorCommitHandoff(
  normalScroll: (offset: number, height: number) => void,
  publish: (offset: number, height: number) => void,
) {
  let pending: (ScheduleAnchorCommit & { height: number }) | null = null;
  let observedY: number | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const issued = new Set<number>();
  const stopTimer = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  const clear = () => {
    stopTimer();
    pending = null;
    observedY = null;
    issued.clear();
  };
  const watchProgress = () => {
    timer ??= setTimeout(() => {
      const latest = pending;
      const alreadyAtTarget = observedY;
      clear();
      if (!latest) return;
      if (alreadyAtTarget !== null) publish(alreadyAtTarget, latest.height);
      else normalScroll(latest.offset, latest.height);
    }, 64);
  };
  return {
    stage(sample: ScheduleAnchorCommit, height: number) {
      pending = { ...sample, height };
      observedY = null;
      issued.add(sample.generation);
      if (issued.size > maxIssuedSamples) {
        const oldest = issued.values().next().value;
        if (oldest !== undefined) issued.delete(oldest);
      }
      // New JS work is not proof of native progress and cannot defer recovery.
      watchProgress();
    },
    observeOffset(y: number) {
      // A stock delegate event confirms the physical position only. It is
      // not a ticket for a generation, but avoids correcting an offset that
      // already arrived when the separate receipt is delayed.
      if (pending && Number.isFinite(y))
        observedY = Math.abs(pending.offset - y) <= 1 ? y : null;
    },
    settled(generation: number, y: number) {
      if (!pending || !issued.has(generation) || !Number.isFinite(y)) return;
      if (pending.generation !== generation) {
        // A trailing native receipt proves movement, but the newest layout is
        // still authoritative. Never publish an older offset or height.
        for (const submitted of issued) {
          if (submitted <= generation) issued.delete(submitted);
        }
        stopTimer();
        watchProgress();
        return;
      }
      const { height } = pending;
      clear();
      publish(y, height);
    },
    clear,
  };
}
