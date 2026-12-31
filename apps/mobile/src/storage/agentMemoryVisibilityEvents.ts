import { subscribeConversationVisibility } from './conversationVisibilityEvents';
import type { SqlDatabase } from '@orot/storage';
import { protectedDatabaseOwnerIdentity } from './protectedReadEpoch';
import type { SavedBookmarkStamp } from './savedBookmarkIncarnations';

/** Exact committed link metadata, not a new read or mutation capability. */
export type BookmarkVisibilityChange =
  | { readonly removed: SavedBookmarkStamp }
  | {
      readonly stored: {
        readonly kind: 'disease_possibilities';
        readonly id: string;
        readonly revision: string;
      };
    };
type Listener = (bookmark?: BookmarkVisibilityChange) => void;

const recentMaterialListeners = new Set<Listener>();

export function subscribeRecentMaterialChanges(listener: () => void) {
  recentMaterialListeners.add(listener);
  const stop = subscribeConversationVisibility(listener);
  return () => {
    recentMaterialListeners.delete(listener);
    stop();
  };
}

const listeners = new WeakMap<object, Set<Listener>>();

/** Bind an opt-in caller to its own guarded connection and its current route lease. */
export function subscribeAgentMemoryVisibility(
  database: SqlDatabase,
  isCurrent: () => boolean,
  invalidate: () => void,
): () => void {
  return subscribeOwnerVisibility(database, isCurrent, () => invalidate());
}

/** The same owner-scoped publication, filtered to exact bookmark receipts. */
export function subscribeSavedBookmarkVisibility(
  database: SqlDatabase,
  isCurrent: () => boolean,
  receive: (change: BookmarkVisibilityChange) => void,
  otherCommittedChange?: () => void,
) {
  return subscribeOwnerVisibility(database, isCurrent, change => {
    if (change) receive(change);
    else otherCommittedChange?.();
  });
}

function subscribeOwnerVisibility(
  database: SqlDatabase,
  isCurrent: () => boolean,
  invalidate: Listener,
): () => void {
  const owner = protectedDatabaseOwnerIdentity(database);
  if (!owner) return () => {};
  const group = listeners.get(owner) ?? new Set<Listener>();
  listeners.set(owner, group);
  const invoke: Listener = bookmark => {
    if (isCurrent()) invalidate(bookmark);
  };
  group.add(invoke);
  return () => {
    group.delete(invoke);
  };
}

/** Call only after a changed outer transaction settles successfully. */
export function notifyCommittedAgentMemoryVisibility(
  database: SqlDatabase,
  bookmark?: BookmarkVisibilityChange,
): void {
  const owner = protectedDatabaseOwnerIdentity(database);
  if (!owner) return;
  publishMaterialChanges(listeners.get(owner), bookmark);
}

/** A new report affects the shared feed, without invalidating memory-only reads. */
export function notifyRecentReportSaved() {
  publishMaterialChanges();
}

function publishMaterialChanges(
  group?: Set<Listener>,
  bookmark?: BookmarkVisibilityChange,
) {
  for (const listener of [...(group ?? []), ...recentMaterialListeners]) {
    if (!group?.has(listener) && !recentMaterialListeners.has(listener))
      continue;
    try {
      if (group?.has(listener)) listener(bookmark);
      else listener();
    } catch {
      /* An observer cannot unwind the durable commit. */
    }
  }
}
