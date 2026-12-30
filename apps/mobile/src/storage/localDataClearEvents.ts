import { replyNotificationInvalidation } from '../replyNotifications/replyNotificationInvalidation';

type Listener = () => void;
export type LocalSourceDeletionOrigin = 'local' | 'healthkit';
export type SourceDeletionEvent = Parameters<typeof notifyLocalSourceDeleted>;
type SourceDeletionListener = (
  origin: LocalSourceDeletionOrigin,
  deletedRecordIds?: ReadonlySet<string>,
) => void;
/** What a removed health row recorded, limited to the fields that decide
 * whether a period aggregate counts it. No values or provenance are kept. */
export type RemovedRowFacts = {
  readonly kind: string;
  readonly effectiveAt?: string;
  readonly startedAt?: string;
  readonly endedAt?: string;
  readonly concept?: string;
  readonly observationKind?: string;
  readonly numeric?: boolean;
};
/** A committed removal of a row's recorded version. A plain deletion has
 * no `later`. An edit lists the versions it wrote, in order, in `later`, and
 * `deleted` marks an edited row that the same commit then deleted. */
export type RemovedRecord = RemovedRowFacts & {
  readonly later?: readonly RemovedRowFacts[];
  readonly deleted?: boolean;
};
/** Facts a committer adds to one deletion event, read in a listener with
 * `sourceDeletionDetailsInDispatch()`. `records` holds, per removed ID, what
 * the removed version recorded. Further committed results of the same commit
 * belong in this object as more optional fields (for example the removed
 * derived summary IDs, `summaryIds?: ReadonlySet<string>`). */
export type HealthKitRemovalOwner = Readonly<{
  database: object;
  mayRefresh(): boolean;
}>;
export type SourceDeletionDetails = {
  /** Transient exact database owner of a committed withdrawal, never logged or stored. */
  readonly databaseOwner?: object;
  /** Exact, transient HealthKit writer owner; consumed only by mounted Records charts. */
  readonly healthKitRemovalOwner?: HealthKitRemovalOwner;
  /** Exact same-transaction proof that a HealthKit commit did not affect Recent catalogs. */
  readonly recentCatalogUnchanged?: true;
  /** The analysis itself was explicitly removed, not a record it cited. */
  readonly removedCatalogArtifactId?: string;
  readonly catalogRemoval?: true;
  /** A fully scoped catalog or Visit deletion. Nonempty changed IDs are exact Visit rows. */
  readonly scopedDerivedDeletion?: Readonly<{
    visitQuestionIds?: ReadonlySet<string>;
    /** Journal markers or indexed descendants whose disappearance was proven in the commit. */
    invalidatedArtifactIds?: ReadonlySet<string>;
  }>;
  /** The first, committed legacy quarantine fence can precede physical deletion. */
  readonly legacySymptomFence?: Readonly<{ id: string; effectiveAt: string }>;
  readonly records?: ReadonlyMap<string, RemovedRecord>;
  /** Summary runs the same commit removed. A run outlives the records it
   * cites. Undefined: unknown, so any displayed Summary may be gone. */
  readonly summaryIds?: ReadonlySet<string>;
  /** Saved conversation reports the same commit removed (with their
   * research results and descendants). Undefined: unknown. */
  readonly artifactIds?: ReadonlySet<string>;
  /** Records a local source deletion removed (the source and its cascading
   * records), sent beside an unscoped notice so existing owners still
   * revalidate. Empty when nothing committed (a failed or rolled-back delete).
   * Owners matching saved record IDs may scope to it. */
  readonly sourceRecordIds?: ReadonlySet<string>;
  /** The conversation itself changed the item. Its messages stay as stored,
   * so an open conversation keeps what it shows and what it is sending. */
  readonly fromConversation?: true;
};
const listeners = new Set<Listener>();
// Removed rows no longer exist as they were, so a committer records what
// each one was. Owners use it to tell whether a period citation could include
// the row. Bounded and dropped on a local data clear: an unknown ID is
// treated as possibly relevant.
const removed = new Map<string, RemovedRecord>();
const maxRemoved = 4096;
let dispatching: SourceDeletionDetails | undefined;

/** Undefined means unknown (treat as relevant). */
export function removedRecord(id: string): RemovedRecord | undefined {
  return removed.get(id);
}
const sourceListeners = new Set<SourceDeletionListener>();

/** Notify in-memory owners after the authoritative local-data transaction commits. */
export function subscribeLocalDataClear(listener: Listener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** One failing observer must not turn an already committed deletion into a reported rollback. */
export function notifyLocalDataCleared() {
  removed.clear();
  replyNotificationInvalidation.invalidate();
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      /* Other owners must still clear their cached data. */
    }
  }
}

/** Revalidate visible derived content after an individual source transaction commits. */
export function subscribeLocalSourceDeletion(
  listener: SourceDeletionListener,
  onlyOrigin?: LocalSourceDeletionOrigin,
) {
  const subscription: SourceDeletionListener = (origin, ids) => {
    if (!onlyOrigin || origin === onlyOrigin) listener(origin, ids);
  };
  sourceListeners.add(subscription);
  return () => {
    sourceListeners.delete(subscription);
  };
}

/** For what an open conversation shows. A change that the conversation itself
 * made removes none of its messages, so nothing there is withdrawn. */
export function subscribeConversationSourceDeletion(
  listener: SourceDeletionListener,
) {
  return subscribeLocalSourceDeletion((origin, ids) => {
    if (!dispatching?.fromConversation) listener(origin, ids);
  });
}

export function notifyLocalSourceDeleted(
  origin: LocalSourceDeletionOrigin = 'local',
  deletedRecordIds?: ReadonlySet<string>,
  details?: SourceDeletionDetails,
) {
  // An ID can be reused: a removal whose row was not captured must not
  // inherit what an earlier removal of the same ID recorded.
  for (const id of deletedRecordIds ?? []) removed.delete(id);
  for (const [id, record] of details?.records ?? []) {
    removed.set(id, record);
    if (removed.size > maxRemoved) removed.delete(removed.keys().next().value!);
  }
  replyNotificationInvalidation.invalidate();
  const outer = dispatching;
  dispatching = details;
  try {
    for (const listener of sourceListeners) {
      try {
        listener(origin, deletedRecordIds);
      } catch {
        /* A committed deletion cannot be rolled back by an observer. */
      }
    }
  } finally {
    dispatching = outer;
  }
}

/** The details of the deletion event being delivered, read synchronously by
 * a listener; undefined outside a delivery or when the event has none. */
export function sourceDeletionDetailsInDispatch() {
  return dispatching;
}
