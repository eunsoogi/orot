import { useLayoutEffect, useState } from 'react';
import { subscribeAppointmentChanges } from '../appointments/appointmentChangeEvents';
import { subscribeExplicitHealthDataRefresh } from '../healthkit/explicitHealthDataRefresh';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../storage/localDataClearEvents';
import {
  acquireIndependentReadEpoch,
  independentReadMutation,
} from '../storage/protectedReadEpoch';
import type { SqlDatabase, SqlExecutor } from '@orot/storage';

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

/** Read through the canonical encrypted owner. A retired owner or a write
 * overlapping the read invalidates the result before it reaches presentation.
 * No app-side protection witness is asked; a real storage failure stays one. */
export async function readProtectedTimeline<T>(
  operation: (sql: SqlExecutor) => Promise<T>,
  session: TimelineReadSession = {},
): Promise<T> {
  const { openLocalAgentMemoryDatabase, isCurrentLocalAgentMemoryDatabase } =
    require('../storage/secureDatabase') as typeof import('../storage/secureDatabase');
  const owner = session.owner ?? (await openLocalAgentMemoryDatabase());
  const currentMutation = independentReadMutation(owner);
  if (
    !isCurrentLocalAgentMemoryDatabase(owner) ||
    (session.owner && session.mutation !== currentMutation)
  )
    throw new TimelineReadRetired('The local read was superseded.');
  const lease = acquireIndependentReadEpoch(owner);
  if (!lease) throw new Error('The local read owner is busy.');
  const assertCurrent = () => {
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
    assertCurrent();
    session.owner = owner;
    session.mutation = currentMutation;
    return result;
  } finally {
    lease.dispose();
  }
}

/**
 * Only an explicit data change (clear, source deletion, appointment change or
 * an explicit health refresh) replaces the mounted page. Tab moves, app
 * returns and lock notifications keep the displayed rows and detail.
 */
export function useTimelineSourceRevision() {
  const [revision, setRevision] = useState(0);
  useLayoutEffect(() => {
    const change = () => setRevision(value => value + 1);
    const subscriptions = [
      subscribeLocalDataClear(change),
      subscribeLocalSourceDeletion(change),
      subscribeAppointmentChanges(change),
      subscribeExplicitHealthDataRefresh(change),
    ];
    return () => {
      for (const stop of subscriptions) stop();
    };
  }, []);
  return revision;
}
