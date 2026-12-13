import { subscribeConversationVisibility } from './conversationVisibilityEvents';
import type { SqlDatabase } from '@orot/storage';
import { protectedDatabaseOwnerIdentity } from './protectedReadEpoch';

const recentMaterialListeners = new Set<() => void>();

export function subscribeRecentMaterialChanges(listener: () => void) {
  recentMaterialListeners.add(listener);
  const stop = subscribeConversationVisibility(listener);
  return () => {
    recentMaterialListeners.delete(listener);
    stop();
  };
}

const listeners = new WeakMap<object, Set<() => void>>();

/** Bind an opt-in caller to its own guarded connection and its current route lease. */
export function subscribeAgentMemoryVisibility(
  database: SqlDatabase,
  isCurrent: () => boolean,
  invalidate: () => void,
): () => void {
  const owner = protectedDatabaseOwnerIdentity(database);
  if (!owner) return () => {};
  const group = listeners.get(owner) ?? new Set<() => void>();
  listeners.set(owner, group);
  const invoke = () => {
    if (isCurrent()) invalidate();
  };
  group.add(invoke);
  return () => {
    group.delete(invoke);
  };
}

/** Call only after a changed outer transaction settles successfully. */
export function notifyCommittedAgentMemoryVisibility(
  database: SqlDatabase,
): void {
  const owner = protectedDatabaseOwnerIdentity(database);
  if (!owner) return;
  publishMaterialChanges(listeners.get(owner));
}

/** A new report affects the shared feed, without invalidating memory-only reads. */
export function notifyRecentReportSaved() {
  publishMaterialChanges();
}

function publishMaterialChanges(group?: Set<() => void>) {
  for (const listener of [...(group ?? []), ...recentMaterialListeners]) {
    if (!group?.has(listener) && !recentMaterialListeners.has(listener))
      continue;
    try {
      listener();
    } catch {
      /* An observer cannot unwind the durable commit. */
    }
  }
}
