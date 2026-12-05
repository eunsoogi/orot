import { useLayoutEffect, useState } from 'react';
import { subscribeAppointmentChanges } from '../appointments/appointmentChangeEvents';
import { subscribeExplicitHealthDataRefresh } from '../healthkit/explicitHealthDataRefresh';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../storage/localDataClearEvents';
import type { SqlDatabase, SqlExecutor } from '@orot/storage';

export class TimelineReadRetired extends Error {}
export type TimelineReadSession = { owner?: SqlDatabase };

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

/** Read through the canonical encrypted owner. Only an owner replacement
 * retires the read: unrelated writes, such as Conversation tool events, never
 * refuse or discard it. Deletions arrive as source events; a real storage
 * failure stays one. */
export async function readProtectedTimeline<T>(
  operation: (sql: SqlExecutor) => Promise<T>,
  session: TimelineReadSession = {},
): Promise<T> {
  const { openLocalAgentMemoryDatabase, isCurrentLocalAgentMemoryDatabase } =
    require('../storage/secureDatabase') as typeof import('../storage/secureDatabase');
  const owner = session.owner ?? (await openLocalAgentMemoryDatabase());
  const assertCurrent = () => {
    if (!isCurrentLocalAgentMemoryDatabase(owner))
      throw new TimelineReadRetired('The local read was superseded.');
  };
  assertCurrent();
  const result = await operation({
    execute(query, parameters) {
      assertCurrent();
      return owner.execute(query, parameters);
    },
  });
  assertCurrent();
  session.owner = owner;
  return result;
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
