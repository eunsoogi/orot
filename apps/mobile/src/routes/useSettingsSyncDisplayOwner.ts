import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import { createNativeProtectedDataWitness } from '../storage/nativeProtectedData';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';

type Protection = NonNullable<
  ReturnType<typeof createNativeProtectedDataWitness>
>;

type Display = {
  retained: () => boolean;
  current: () => boolean;
  read: <T>(load: () => Promise<T>) => Promise<T>;
  confirm: () => Promise<boolean>;
};

function createSyncDisplayOwner(
  protection: Protection,
  ownership: NavigationRouteOwnership | undefined,
  onUpdate: (display: Display | null) => void,
) {
  let generation = 0;
  let ready = false;
  let locked = false;
  let retired = false;
  let proving = false;
  let verified = false;
  const pending = new Set<() => void>();
  const retained = () => !retired && ownership?.isRetained?.() !== false;
  const current = () =>
    retained() &&
    !locked &&
    ownership?.isCurrent() !== false &&
    protection.isForeground();
  const confirm = async () => {
    if (!current()) return false;
    const attempt = generation;
    const available = await protection.confirmAvailable();
    return available && attempt === generation && current();
  };

  // Restart only unfinished reads. A held native reply cannot replace the
  // newer result or force a sibling checkpoint to be loaded a second time.
  function read<T>(load: () => Promise<T>) {
    return new Promise<T>((resolve, reject) => {
      let started: number | undefined;
      const run = async () => {
        if (!retained()) {
          pending.delete(run);
          reject(new Error('Sync status owner retired'));
          return;
        }
        if (!current() || !verified || started === generation) return;
        const attempt = generation;
        started = attempt;
        const owns = () =>
          retained() && attempt === generation && pending.has(run);
        try {
          const result = await load();
          if (owns()) resolve(result);
        } catch (error) {
          if (owns()) reject(error);
        } finally {
          if (owns()) pending.delete(run);
        }
      };
      pending.add(run);
      wake();
    });
  }
  async function wake() {
    if (!retained()) {
      pending.forEach(run => run());
      return;
    }
    if (proving || !current() || (ready && !pending.size)) return;
    if (!verified) {
      const attempt = generation;
      proving = true;
      const permitted = await confirm();
      if (attempt !== generation) return;
      proving = false;
      if (!permitted) return;
      verified = true;
    }
    if (!ready) {
      ready = true;
      onUpdate({ retained, current, read, confirm });
    }
    pending.forEach(run => run());
  }
  const retire = () => {
    retired = true;
    generation++;
    wake();
  };
  const pause = () => {
    generation++;
    proving = verified = false;
  };
  return {
    retire,
    pause,
    wake,
    lock() {
      locked = true;
      pause();
    },
    unlock() {
      locked = false;
      wake();
    },
    routeChanged() {
      if (retired) return;
      if (retained()) wake();
      else {
        retire();
        onUpdate(null);
      }
    },
  };
}

const unsupported = {
  retained: () => true,
  current: () => true,
  read: <T>(load: () => Promise<T>) => load(),
  confirm: async () => true,
  epoch: 0,
};

/** Sync checkpoint/opt-ins wait behind the native protection witness only.
 * An ordinary app return or temporary route cover never revokes a settled owner. */
export function useSettingsSyncDisplayOwner(
  ownership?: NavigationRouteOwnership,
) {
  const protection = useMemo(() => createNativeProtectedDataWitness(), []);
  const epoch = useRef(0);
  const [display, setDisplay] = useState<
    | (Display & {
        readonly ownership?: NavigationRouteOwnership;
        readonly epoch: number;
      })
    | null
  >(null);
  useLayoutEffect(() => {
    if (!protection) return;
    const owner = createSyncDisplayOwner(protection, ownership, next =>
      setDisplay(next ? { ownership, ...next, epoch: ++epoch.current } : null),
    );
    const loss = protection.subscribeToLoss(owner.lock, owner.unlock);
    const phase = subscribeToAppStateChanges(next => {
      if (next === 'active') owner.wake();
      else owner.pause();
    });
    const route = ownership?.subscribe(owner.routeChanged);
    owner.routeChanged();
    return () => {
      owner.retire();
      loss();
      phase.remove();
      route?.();
    };
  }, [protection, ownership]);
  return !protection && Platform.OS !== 'ios'
    ? unsupported
    : display?.ownership === ownership && display?.retained()
      ? display
      : null;
}
