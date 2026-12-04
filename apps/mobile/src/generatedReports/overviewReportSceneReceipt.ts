import {
  readOverviewNativeSceneIdentity,
  waitForOverviewNativeScene,
  type OverviewNativeSceneIdentity,
} from '../navigation/overviewNativeSceneAdmission';

type ScenePort = {
  readonly wait: typeof waitForOverviewNativeScene;
  readonly read: typeof readOverviewNativeSceneIdentity;
};

const nativeScene: ScenePort = {
  wait: waitForOverviewNativeScene,
  read: readOverviewNativeSceneIdentity,
};

/** Call under the existing persistent native retirement and protected writer watchers.
 * This object proves only scene continuity. It does not grant access to storage. */
export function createOverviewReportSceneReceipt(
  signal: AbortSignal,
  current: () => boolean,
  port = nativeScene,
) {
  let original: OverviewNativeSceneIdentity | undefined;
  let activeFloor: number | undefined;
  let invalid = false;
  const live = () => !invalid && !signal.aborted && current();
  const ready = async () => {
    if (!live() || !(await port.wait(signal, live)) || !live()) return;
    try {
      const identity = await port.read();
      return live() ? identity : undefined;
    } catch {
      return undefined;
    }
  };
  const matchesOwner = (stamp: OverviewNativeSceneIdentity) =>
    original?.window === stamp.window && original.lock === stamp.lock;
  return {
    matchesInitial(stamp: OverviewNativeSceneIdentity) {
      return matchesOwner(stamp) && original?.active === stamp.active;
    },
    // Call exactly once, before opening the protected database.
    async open() {
      if (original) return false;
      const stamp = await ready();
      if (!stamp || original) return false;
      original = stamp;
      activeFloor = stamp.active;
      return true;
    },
    // First presentation must never cross a native active generation.
    async confirmRead() {
      if (!original) return false;
      const stamp = await ready();
      if (!stamp || !matchesOwner(stamp) || stamp.active !== original.active) {
        invalid = true;
        return false;
      }
      return true;
    },
    // This is only for the already admitted body whose SQL epoch is still current.
    async confirmRetained(onOwnerLost?: () => void) {
      if (activeFloor === undefined) return false;
      const stamp = await ready();
      // A failed or unavailable scene probe grants no access but can be retried.
      if (!stamp) return false;
      if (!matchesOwner(stamp) || stamp.active < activeFloor) {
        invalid = true;
        onOwnerLost?.();
        return false;
      }
      activeFloor = stamp.active;
      return true;
    },
  };
}

export type OverviewReportSceneReceipt = ReturnType<
  typeof createOverviewReportSceneReceipt
>;
