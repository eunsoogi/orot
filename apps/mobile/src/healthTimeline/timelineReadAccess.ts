import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { subscribeAppointmentChanges } from '../appointments/appointmentChangeEvents';
import { subscribeExplicitHealthDataRefresh } from '../healthkit/explicitHealthDataRefresh';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../storage/localDataClearEvents';
import { readVisitProtectionGeneration } from '../encounterReview/localEncounterProtection';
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

/** A parked page can compare its captured local owner without reopening storage. */
export function isCurrentTimelineReadSession(session: TimelineReadSession) {
  if (!session.owner) return true;
  const { isCurrentLocalAgentMemoryDatabase } =
    require('../storage/secureDatabase') as typeof import('../storage/secureDatabase');
  return isCurrentLocalAgentMemoryDatabase(session.owner);
}

/** Native date sheets may complete after this database was retired. */
export function captureTimelineReadOwner(owner: SqlDatabase | undefined) {
  return () => Boolean(owner && isCurrentTimelineReadSession({ owner }));
}

/** The displayed owner may survive a write, but old cursors cannot serve new reads. */
export function isCurrentTimelineReadRevision(session: TimelineReadSession) {
  return (
    isCurrentTimelineReadSession(session) &&
    (!session.owner ||
      session.mutation === independentReadMutation(session.owner))
  );
}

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

/**
 * Ordinary foreground verification changes read readiness only. A lock or
 * authoritative source change retires the mounted page and open detail.
 */
export function useTimelineReadAccess(active: boolean) {
  const [snapshot, setSnapshot] = useState<{
    access: TimelineAccess;
    revision: number;
  }>({ access: 'checking', revision: 0 });
  const [ready, setReady] = useState(false);
  const refreshCurrent = useRef<(() => void) | undefined>(undefined);
  const onProtectionCover = useCallback(() => refreshCurrent.current?.(), []);
  const focused = useRef(active);
  focused.current = active;
  const reconcile = useRef<(() => void) | undefined>(undefined);
  useLayoutEffect(() => {
    const witness = createNativeProtectedDataWitness();
    let request = 0;
    let displayed: TimelineAccess = 'checking';
    let protection: string | undefined;
    const publish = (access: TimelineAccess) => {
      displayed = access;
      setSnapshot(previous => ({ access, revision: previous.revision + 1 }));
    };
    const restrict = () => {
      request++;
      protection = undefined;
      setReady(false);
      publish('restricted');
    };
    const refresh = (changed = false) => {
      const exact = ++request;
      setReady(false);
      if (changed) publish('checking');
      if (!focused.current || !witness?.isForeground()) return;
      Promise.all([
        witness.readAvailability(),
        readVisitProtectionGeneration(),
      ]).then(([allowed, generation]) => {
        if (request !== exact || !witness.isForeground()) return;
        if (allowed === false) {
          restrict();
          return;
        }
        if (protection && generation && protection !== generation)
          publish('checking');
        if (allowed === true && (!protection || generation)) {
          protection = generation;
          if (displayed !== 'allowed') publish('allowed');
          setReady(true);
        } else if (displayed !== 'allowed') publish('restricted');
      });
    };
    const change = () => refresh(true);
    refreshCurrent.current = change;
    const subscriptions = [
      witness?.subscribeToLoss(restrict, false),
      subscribeLocalDataClear(change),
      subscribeLocalSourceDeletion(change),
      subscribeAppointmentChanges(change),
      subscribeExplicitHealthDataRefresh(change),
    ];
    const phase = AppState.addEventListener('change', value => {
      if (value === 'active') refresh();
      else {
        request++;
        setReady(false);
      }
    });
    reconcile.current = witness ? refresh : restrict;
    return () => {
      request++;
      refreshCurrent.current = undefined;
      reconcile.current = undefined;
      setReady(false);
      phase.remove();
      for (const stop of subscriptions) stop?.();
    };
  }, []);
  useLayoutEffect(() => reconcile.current?.(), [active]);
  return { ...snapshot, ready, onProtectionCover };
}
