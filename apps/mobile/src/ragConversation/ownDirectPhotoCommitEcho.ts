import { createNativeProtectedDataWitness } from '../storage/nativeProtectedData';

export type DirectPhotoComposerState = {
  images?: readonly string[];
  picking?: true;
  sending?: true;
  message?: string;
};

/** Keep an optional listener echo separate from normal caption settlement.
 * A positive epoch after unlock cannot revive a locally observed loss. Native
 * must still enforce its own independently authenticated reservation fence. */
export function ownDirectPhotoCommitEcho(
  visible: () => boolean,
  signal: AbortSignal,
) {
  let retired = false;
  let releasePending = () => {};
  const retire = () => {
    retired = true;
    releasePending();
  };
  signal.addEventListener('abort', retire, { once: true });
  let stop: (() => void) | undefined;
  let witness: ReturnType<typeof createNativeProtectedDataWitness> = null;
  try {
    witness = createNativeProtectedDataWitness();
    stop = witness?.subscribeToLoss(retire);
  } catch {
    retired = true;
  }
  return {
    async publish(
      acknowledge: (() => Promise<void>) | undefined,
      current: () => boolean,
      confirmCommitted: () => Promise<boolean>,
    ) {
      if (!acknowledge || !stop || !witness) return;
      const owned = () =>
        !retired &&
        !signal.aborted &&
        visible() &&
        current() &&
        witness?.isForeground() === true;
      try {
        if (
          owned() &&
          (await witness.confirmAvailable()) &&
          owned() &&
          (await confirmCommitted()) &&
          owned()
        )
          await new Promise<void>(resolve => {
            releasePending = resolve;
            acknowledge().then(resolve, resolve);
          });
      } catch {
        // No echo on an unknown protection or ownership state.
      }
    },
    dispose() {
      retire();
      signal.removeEventListener('abort', retire);
      try {
        stop?.();
      } catch {
        // Already retired; disposal cannot affect the committed caption.
      }
    },
  };
}
