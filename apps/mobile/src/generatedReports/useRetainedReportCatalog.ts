import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';
import { conversationExecutionNative } from '../ragConversation/conversationExecutionNative';
import { useGeneratedReportAccess } from './useGeneratedReportAccess';

type CatalogOwner = {
  current: () => boolean;
  unsubscribe: () => void;
};

export function useRetainedReportCatalog(
  active: boolean,
  ownership: NavigationRouteOwnership | undefined,
  retain: boolean,
  reset: () => void,
  abort: () => void,
) {
  const catalog = useRef<CatalogOwner | null>(null);
  const accessEpoch = useRef(0);
  const ready = useRef(true);
  const [blocked, block] = useState(false);
  const update = useCallback((next: boolean) => {
    ready.current = next;
    block(!next);
  }, []);
  const invalidate = useCallback(() => {
    ++accessEpoch.current;
    catalog.current?.unsubscribe();
    catalog.current = null;
    update(true);
    reset();
  }, [reset, update]);
  const suspend = useCallback(() => {
    const phase = AppState.currentState;
    const owner = catalog.current;
    if (phase === 'active' && !owner) {
      abort();
      return;
    }
    if (
      !owner?.current() ||
      (phase !== 'inactive' && phase !== 'background' && phase !== 'active')
    ) {
      invalidate();
      return;
    }
    ++accessEpoch.current;
    update(false);
    abort();
  }, [abort, invalidate, update]);
  const { accessVersion, canAccess: focused } = useGeneratedReportAccess(
    active,
    ownership,
    invalidate,
    abort,
    retain,
    undefined,
    retain ? suspend : undefined,
  );
  useLayoutEffect(() => {
    if (!focused() || ready.current) return;
    const owner = catalog.current;
    if (!owner?.current()) {
      invalidate();
      return;
    }
    const epoch = accessEpoch.current;
    let canceled = false;
    const confirm = async () => {
      const native = conversationExecutionNative();
      if (!native?.bridgeAvailable) return;
      const available = await native.protectedDataAvailable().catch(() => null);
      if (
        canceled ||
        accessEpoch.current !== epoch ||
        catalog.current !== owner ||
        !focused()
      )
        return;
      if (!owner.current() || available === false) invalidate();
      else if (available === true && native.currentPhase?.() === 'active')
        update(true);
    };
    confirm().catch(() => undefined);
    return () => {
      canceled = true;
    };
  }, [accessVersion, focused, invalidate, update]);
  useLayoutEffect(
    () => () => {
      catalog.current?.unsubscribe();
      catalog.current = null;
    },
    [],
  );
  const admit = useCallback(
    (current?: () => boolean) => {
      if (!retain || !current) return true;
      if (!current()) return false;
      const native = conversationExecutionNative();
      if (!native?.bridgeAvailable) return true;
      catalog.current?.unsubscribe();
      catalog.current = {
        current,
        unsubscribe: native.subscribe(event => {
          if (event.kind === 'protectedData' && !event.available) invalidate();
        }),
      };
      return current();
    },
    [invalidate, retain],
  );
  const canList = useCallback(
    async (current?: () => boolean) => {
      if (!retain || !current) return true;
      const native = conversationExecutionNative();
      if (!native?.bridgeAvailable) return current();
      return (await native.protectedDataAvailable()) === true && current();
    },
    [retain],
  );
  const canAccess = useCallback(
    () => focused() && ready.current && (catalog.current?.current() ?? true),
    [focused],
  );
  return { accessVersion, admit, blocked, canAccess, canList, invalidate };
}
