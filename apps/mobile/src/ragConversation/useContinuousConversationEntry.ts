import { useAppRuntimeActive } from '../appEntry/AppRuntimeActivation';
import { useEffect, useRef } from 'react';
import type {
  ConversationSession,
  ConversationSessions,
} from './conversationSessionTypes';
import type { ConversationEntryContext } from '../aiFeatures/integration/conversationIntent';
import { useConversationEntryIntent } from './useConversationEntryIntent';
import { visibleSavedHistoryDisplay } from './conversationSavedHistoryDisplay';

/**
 * An owned scene that briefly loses action authority (a navigation decision
 * or transition) and regains it is not route re-entry. Its selection needs no
 * new model lookup when it shows saved rows, or when it is an attached
 * conversation with nothing to restore (an empty conversation has no saved
 * rows to display). A new lookup marks the selection pending, which an entry
 * waiting for usable history (a Daily Summary reminder) must not retrigger.
 */
function selectionSettled(
  store: ConversationSessions,
  session: ConversationSession,
) {
  if (visibleSavedHistoryDisplay(session) !== undefined) return true;
  return (
    !session.quarantined &&
    !session.restoring &&
    !session.restoreFailed &&
    !session.historyRetryPending &&
    !session.leaseRefreshRequired &&
    !session.modelSelectionPending &&
    !session.modelSelectionFailed &&
    store.toolSourceSessionId(session.id) != null
  );
}

/** Reconcile the active model on route return, then apply an entry only after same-id restoration settles. */
export function useContinuousConversationEntry(
  store: ConversationSessions,
  context: ConversationEntryContext | undefined,
  session: ConversationSession,
  revision: number | undefined,
  current: boolean,
  ownsPresentation = current,
) {
  const runtimeActive = useAppRuntimeActive();
  const selection = useRef({ revision, changed: false });
  const synchronized = useRef<
    { store: ConversationSessions; revision?: number } | undefined
  >(undefined);
  useEffect(() => {
    if (selection.current.revision !== revision)
      selection.current = { revision, changed: true };
    if (!ownsPresentation) synchronized.current = undefined;
    if (!runtimeActive || !current) return;
    const snapshot = store.getSnapshot();
    const active = snapshot.sessions.find(
      item => item.id === snapshot.activeId,
    );
    if (
      synchronized.current?.store === store &&
      synchronized.current.revision === revision &&
      active &&
      selectionSettled(store, active)
    )
      return;
    // Backgrounding a still-owned scene is not route reentry. Do not replace
    // the current model lookup or transiently drop validated transcript rows.
    synchronized.current = { store, revision };
    // An explicit provider edit is a strict selection change, not a route return.
    const routeReturn = selection.current.changed
      ? undefined
      : 'restart-interrupted-initial-page';
    selection.current.changed = false;
    store.synchronizeModel(true, routeReturn).catch(() => {});
  }, [store, revision, current, ownsPresentation, runtimeActive]);
  useConversationEntryIntent(
    store,
    runtimeActive && current ? context : undefined,
    session.id,
    Boolean(
      session.restoring ||
      session.modelSelectionPending ||
      session.restoreFailed ||
      session.modelSelectionFailed,
    ),
  );
}
