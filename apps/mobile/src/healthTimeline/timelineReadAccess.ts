import { useLayoutEffect, useState } from 'react';
import { AppState } from 'react-native';
import { subscribeAppointmentChanges } from '../appointments/appointmentChangeEvents';
import { subscribeExplicitHealthDataRefresh } from '../healthkit/explicitHealthDataRefresh';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../storage/localDataClearEvents';
import { createNativeProtectedDataWitness } from '../storage/nativeProtectedData';
import {
  acquireIndependentReadEpoch,
  independentReadMutation,
} from '../storage/protectedReadEpoch';
import type { SqlDatabase, SqlExecutor } from '@orot/storage';

export type TimelineAccess = 'checking' | 'restricted' | 'allowed';

export class TimelineReadRestricted extends Error {}
export class TimelineReadRetired extends Error {}
export type TimelineReadSession = {
  owner?: SqlDatabase;
  mutation?: number;
};

/** Read through the canonical encrypted owner. A retired owner or write
 * overlapping the read invalidates the result before it reaches presentation. */
export async function readProtectedTimeline<T>(
  operation: (sql: SqlExecutor) => Promise<T>,
  session: TimelineReadSession = {},
): Promise<T> {
  const witness = createNativeProtectedDataWitness();
  if (!witness?.isForeground() || !(await witness.confirmAvailable()))
    throw new TimelineReadRestricted();
  let lost = false;
  const stop = witness.subscribeToLoss(() => {
    lost = true;
  });
  try {
    if (!witness.isForeground() || !(await witness.confirmAvailable()))
      throw new TimelineReadRestricted();
    const { openLocalAgentMemoryDatabase, isCurrentLocalAgentMemoryDatabase } =
      require('../storage/secureDatabase') as typeof import('../storage/secureDatabase');
    const owner = session.owner ?? (await openLocalAgentMemoryDatabase());
    if (lost || !witness.isForeground()) throw new TimelineReadRestricted();
    const currentMutation = independentReadMutation(owner);
    if (
      !isCurrentLocalAgentMemoryDatabase(owner) ||
      (session.owner && session.mutation !== currentMutation)
    )
      throw new TimelineReadRetired('The local read was superseded.');
    const lease = acquireIndependentReadEpoch(owner);
    if (!lease) throw new Error('The local read owner is busy.');
    const assertCurrent = () => {
      if (lost || !witness.isForeground()) throw new TimelineReadRestricted();
      if (!isCurrentLocalAgentMemoryDatabase(owner) || !lease.current())
        throw new TimelineReadRetired('The local read was superseded.');
    };
    try {
      const result = await operation({
        execute(query, parameters) {
          assertCurrent();
          return owner.execute(query, parameters);
        },
      });
      if (
        !(await witness.confirmAvailable()) ||
        lost ||
        !witness.isForeground()
      )
        throw new TimelineReadRestricted();
      assertCurrent();
      session.owner = owner;
      session.mutation = currentMutation;
      return result;
    } finally {
      lease.dispose();
    }
  } catch (error) {
    if (lost || !witness.isForeground()) throw new TimelineReadRestricted();
    throw error;
  } finally {
    stop();
  }
}

/** Invalidate mounted pages and detail together when the local source authority changes. */
export function useTimelineReadAccess(active: boolean) {
  const [snapshot, setSnapshot] = useState<{
    access: TimelineAccess;
    revision: number;
  }>({
    access: 'checking',
    revision: 0,
  });
  useLayoutEffect(() => {
    if (!active) return;
    const witness = createNativeProtectedDataWitness();
    let generation = 0;
    const publish = (access: TimelineAccess) =>
      setSnapshot(previous => ({ access, revision: previous.revision + 1 }));
    const restrict = () => {
      generation++;
      publish('restricted');
    };
    const refresh = () => {
      if (!witness?.isForeground()) {
        restrict();
        return;
      }
      const request = ++generation;
      publish('checking');
      witness.confirmAvailable().then(allowed => {
        if (generation === request) publish(allowed ? 'allowed' : 'restricted');
      });
    };
    const subscriptions = [
      witness?.subscribeToLoss(restrict),
      subscribeLocalDataClear(refresh),
      subscribeLocalSourceDeletion(refresh),
      subscribeAppointmentChanges(refresh),
      subscribeExplicitHealthDataRefresh(refresh),
    ];
    const phase = AppState.addEventListener('change', value => {
      if (value === 'active') refresh();
    });
    refresh();
    return () => {
      generation++;
      phase.remove();
      for (const stop of subscriptions) stop?.();
    };
  }, [active]);
  return snapshot;
}
