import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import { createNativeProtectedDataWitness } from '../storage/nativeProtectedData';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';

type Protection = NonNullable<
  ReturnType<typeof createNativeProtectedDataWitness>
>;

function createSyncDisplayOwner(
  protection: Protection,
  ownership: NavigationRouteOwnership | undefined,
  onUpdate: (current: (() => boolean) | null) => void,
) {
  let revision = 0;
  let active = false;
  let retired = false;
  let pending = false;
  const retained = () => ownership?.isRetained?.() !== false;
  const canProve = () =>
    !retired &&
    retained() &&
    ownership?.isCurrent() !== false &&
    protection.isForeground();
  const revoke = () => {
    revision += 1;
    active = false;
    pending = false;
    onUpdate(null);
  };
  const prove = async () => {
    if (active || pending || !canProve()) return;
    const attempt = revision;
    pending = true;
    const available = await protection.confirmAvailable();
    if (attempt !== revision || retired) return;
    pending = false;
    if (!available || !canProve()) return;
    active = true;
    onUpdate(() => !retired && active && revision === attempt && retained());
  };
  return {
    revoke,
    prove,
    routeChanged() {
      if (retired) return;
      if (retained()) void prove();
      else {
        retired = true;
        revoke();
      }
    },
    retire() {
      retired = true;
      revision += 1;
    },
  };
}

const unsupported = { current: () => true, epoch: 0 };

/** Sync checkpoint/opt-ins wait behind the native protection witness only.
 * An ordinary app return or temporary route cover never revokes a settled owner. */
export function useSettingsSyncDisplayOwner(
  ownership?: NavigationRouteOwnership,
) {
  const protection = useMemo(() => createNativeProtectedDataWitness(), []);
  const epoch = useRef(0);
  const [display, setDisplay] = useState<{
    readonly ownership?: NavigationRouteOwnership;
    readonly current: () => boolean;
    readonly epoch: number;
  } | null>(null);
  useLayoutEffect(() => {
    if (!protection) return;
    const owner = createSyncDisplayOwner(protection, ownership, current =>
      setDisplay(
        current ? { ownership, current, epoch: ++epoch.current } : null,
      ),
    );
    const loss = protection.subscribeToLoss(owner.revoke, false, owner.prove);
    const phase = subscribeToAppStateChanges(next => {
      if (next === 'active') void owner.prove();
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
    : display?.ownership === ownership && display?.current()
      ? display
      : null;
}
