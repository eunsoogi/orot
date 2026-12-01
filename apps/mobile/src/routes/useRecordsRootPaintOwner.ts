import { useLayoutEffect, useRef, useState } from 'react';
import type { RecentMaterialReadyLease } from '../generatedReports/certifiedRecentMaterialPage';
import { conversationExecutionNative } from '../ragConversation/conversationExecutionNative';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../storage/localDataClearEvents';

/** A paint lease keeps only the admitted database identity. Phase loss
 * revokes the canonical read lease; it does not provide read authority here. */
export function createRecordsRootPaintOwner(
  isDatabaseCurrent: (
    database: RecentMaterialReadyLease['database'],
  ) => boolean,
) {
  let current: RecentMaterialReadyLease | undefined;
  let refusedGrant: RecentMaterialReadyLease | undefined;
  return {
    retire(fresh?: RecentMaterialReadyLease) {
      if (fresh) refusedGrant = fresh;
      current = undefined;
    },
    observe(fresh: RecentMaterialReadyLease) {
      if (fresh === refusedGrant || !fresh.isCurrent()) return;
      if (current?.database === fresh.database && current.isCurrent())
        return current;
      if (!isDatabaseCurrent(fresh.database)) return;
      const admitted: RecentMaterialReadyLease = {
        database: fresh.database,
        isCurrent() {
          if (current !== admitted) return false;
          if (!isDatabaseCurrent(admitted.database)) current = undefined;
          return current === admitted;
        },
      };
      return (current = admitted);
    },
  };
}

function isDatabaseCurrent(database: RecentMaterialReadyLease['database']) {
  const { isCurrentLocalAgentMemoryDatabase } =
    require('../storage/secureDatabase') as typeof import('../storage/secureDatabase');
  return isCurrentLocalAgentMemoryDatabase(database);
}
export function useRecordsRootPaintOwner(
  enabled: boolean,
  fresh: RecentMaterialReadyLease | undefined,
) {
  const latest = useRef(fresh);
  latest.current = fresh;
  const [owner, setOwner] = useState<RecentMaterialReadyLease>();
  const grantor = useRef<
    ReturnType<typeof createRecordsRootPaintOwner> | undefined
  >(undefined);
  useLayoutEffect(() => {
    if (!enabled) return;
    const native = conversationExecutionNative();
    if (!native?.bridgeAvailable) return;
    const activeGrantor = createRecordsRootPaintOwner(isDatabaseCurrent);
    grantor.current = activeGrantor;
    function retire() {
      activeGrantor.retire(latest.current);
      setOwner(undefined);
    }
    const stopNative = native.subscribe(event => {
      if (event.kind === 'protectedData' && !event.available) retire();
    });
    const stopClear = subscribeLocalDataClear(retire);
    const stopDelete = subscribeLocalSourceDeletion(retire);
    return () => {
      activeGrantor.retire();
      if (grantor.current === activeGrantor) grantor.current = undefined;
      stopDelete();
      stopClear();
      stopNative();
    };
  }, [enabled]);
  useLayoutEffect(() => {
    if (enabled && fresh) setOwner(grantor.current?.observe(fresh));
  }, [enabled, fresh]);
  return enabled && owner?.isCurrent() ? owner : undefined;
}
