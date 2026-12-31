import type { SqlDatabase } from '@orot/storage';
import { createConversationArtifactStorage } from '../storage/conversationArtifactStorage';
import { subscribeSavedBookmarkVisibility } from '../storage/agentMemoryVisibilityEvents';
import { pendingPresentationRead } from '../storage/pendingPresentationRead';
import type { GeneratedReportDetail } from './types';

/** The selected report's receipt follows the exact database owner and original
 * revision, even if the action unmounts while its settled body is covered.
 * Rendering never restores or reviews the saved report's source records. */
export async function selectedPossibilityBookmark(
  database: SqlDatabase,
  id: string,
  original: { readonly revision: string; readonly sourceChanged: boolean },
  signal: AbortSignal,
  current: () => boolean,
): Promise<
  Pick<GeneratedReportDetail, 'bookmarkOriginal' | 'bookmarkStored'> | undefined
> {
  if (!current()) return;
  const storage = createConversationArtifactStorage(database);
  let stored = false;
  let observations = 0;
  const listeners = new Set<() => void>();
  const update = (next: boolean) => {
    if (stored === next) return;
    stored = next;
    listeners.forEach(listener => listener());
  };
  let initializing = true;
  let stopPending: (() => void) | undefined;
  let pendingObservation: number | undefined;
  const cancelPending = () => {
    pendingObservation = undefined;
    stopPending?.();
    stopPending = undefined;
  };
  const readReceipt = (live: () => boolean) =>
    storage.readSavedDiseasePossibilitiesPin(id, live, true);
  const refresh = () => {
    // Generic committed material events do not carry the affected summary.
    // Only an already kept (or not yet resolved) link needs a new passive
    // metadata receipt. A newer commit also supersedes an unfinished
    // refresh, even before its first kept state is shown. No source or
    // saved-body query belongs here.
    if (
      original.sourceChanged ||
      (!stored && !initializing && pendingObservation === undefined)
    )
      return;
    const expected = ++observations;
    cancelPending();
    pendingObservation = expected;
    const settled = () => {
      if (pendingObservation === expected) pendingObservation = undefined;
    };
    stopPending = pendingPresentationRead(
      async attempt => {
        const live = () =>
          current() && !attempt.aborted && observations === expected;
        if (!live()) {
          if (!attempt.aborted) settled();
          return;
        }
        const revision = await readReceipt(live);
        if (!attempt.aborted) settled();
        if (live()) update(revision === original.revision);
      },
      () => {
        settled();
        if (current() && observations === expected) update(false);
      },
      true,
    );
  };
  const stop = subscribeSavedBookmarkVisibility(
    database,
    current,
    change => {
      if ('removed' in change) {
        if (
          change.removed.kind !== 'disease_possibilities' ||
          change.removed.id !== id
        )
          return;
        observations++;
        cancelPending();
        update(false);
      } else if (change.stored.id === id) {
        observations++;
        cancelPending();
        update(
          !original.sourceChanged &&
            change.stored.revision === original.revision,
        );
      }
    },
    refresh,
  );
  const retire = () => {
    stop();
    cancelPending();
  };
  signal.addEventListener('abort', retire, { once: true });
  // Subscribe before the passive lookup: a committed removal/re-pin that
  // overtakes that snapshot is the newer receipt for this exact owner.
  const initial =
    !original.sourceChanged &&
    (await readReceipt(current).catch(() => null)) === original.revision;
  if (!current()) {
    retire();
    return;
  }
  initializing = false;
  if (!observations) stored = initial;
  return {
    bookmarkOriginal: async (selected, onNewCommit) => {
      const before = observations;
      const committed = await storage.bookmarkDiseasePossibilities({
        id,
        revision: original.revision,
        current: () => current() && selected(),
        onNewCommit,
      });
      // The idempotent boolean is not allowed to resurrect a newer removal.
      if (committed && observations === before) update(true);
      return committed;
    },
    bookmarkStored: {
      getSnapshot: () => current() && stored,
      subscribe(listener) {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    },
  };
}
