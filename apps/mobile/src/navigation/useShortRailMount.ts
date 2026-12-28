import { useContext, useId, useLayoutEffect, useRef, useState } from 'react';
import { NavigationWindowActionAttachment } from './NavigationWindowActionAttachment';
import { useMeasuredRailFallbackHost } from './useMeasuredRailFallbackHost';
import type { NavigationScrollRailPlan } from './useMeasuredScrollRail';

export type NativeShortRailMountReceipt = Readonly<{
  request: string;
  plan: string;
  order: number;
  mounted: boolean;
}>;

/** A geometric plan is not a mounted target. Use the same receipt to expose
 * a measured rail and to retire its independently measured escape. */
export function useShortRailMount(plan: NavigationScrollRailPlan | undefined) {
  const fallback = useMeasuredRailFallbackHost(plan);
  const { epoch, isCurrent } = useContext(NavigationWindowActionAttachment);
  const surface = useId();
  const identity = plan?.identity;
  const [probe, setProbe] = useState({ identity, epoch, revision: 0 });
  if (probe.identity !== identity || probe.epoch !== epoch) {
    setProbe({ identity, epoch, revision: probe.revision + 1 });
  }
  const request =
    identity && probe.identity === identity && probe.epoch === epoch
      ? JSON.stringify([surface, epoch, probe.revision])
      : undefined;
  const [native, setNative] = useState<NativeShortRailMountReceipt>();
  const live = useRef<NativeShortRailMountReceipt | undefined>(undefined);
  const committed = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    committed.current = request;
    return () => {
      if (committed.current === request) committed.current = undefined;
    };
  }, [request]);
  const matches = (receipt: NativeShortRailMountReceipt | undefined) =>
    Boolean(
      request &&
      receipt?.request === request &&
      receipt.plan === identity &&
      isCurrent(epoch),
    );
  return {
    fallback,
    rejected: fallback.rejected || (matches(native) && !native?.mounted),
    isRejected: () =>
      fallback.isRejected() ||
      (committed.current === request &&
        matches(live.current) &&
        !live.current?.mounted),
    isMounted: () =>
      fallback.isCurrent() ||
      Boolean(
        committed.current === request &&
        matches(native) &&
        native?.mounted &&
        live.current === native,
      ),
    nativeRequest: request
      ? {
          request,
          plan: identity,
          granted: matches(native) && native?.mounted === true,
        }
      : undefined,
    receiveNative(receipt: NativeShortRailMountReceipt) {
      const previous = live.current;
      if (
        committed.current !== request ||
        !matches(receipt) ||
        !Number.isSafeInteger(receipt.order) ||
        typeof receipt.mounted !== 'boolean' ||
        (previous?.request === request &&
          previous &&
          receipt.order <= previous.order)
      )
        return;
      live.current = receipt;
      setNative(receipt);
    },
  };
}
export type ShortRailMount = ReturnType<typeof useShortRailMount>;
