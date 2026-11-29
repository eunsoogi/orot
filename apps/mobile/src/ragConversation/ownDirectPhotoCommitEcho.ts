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
  let stop: (() => void) | undefined;
  let witness: ReturnType<typeof createNativeProtectedDataWitness> = null;
  try {
    witness = createNativeProtectedDataWitness();
    stop = witness?.subscribeToLoss(() => {
      retired = true;
    });
  } catch {
    retired = true;
  }
  return {
    async publish(
      acknowledge: (() => void) | undefined,
      current: () => boolean,
    ) {
      if (!acknowledge || !stop || !witness) return;
      const owned = () =>
        !retired &&
        !signal.aborted &&
        visible() &&
        current() &&
        witness?.isForeground() === true;
      try {
        if (owned() && (await witness.confirmAvailable()) && owned())
          acknowledge();
      } catch {
        // No echo on an unknown protection or ownership state.
      }
    },
    dispose() {
      retired = true;
      try {
        stop?.();
      } catch {
        // Already retired; disposal cannot affect the committed caption.
      }
    },
  };
}
