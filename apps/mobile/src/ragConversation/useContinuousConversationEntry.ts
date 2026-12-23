import { useAppRuntimeActive } from '../appEntry/AppRuntimeActivation';
import { useEffect, useRef } from 'react';
import type {
  ConversationSession,
  ConversationSessions,
} from './conversationSessionTypes';
import type { ConversationEntryContext } from '../aiFeatures/integration/conversationIntent';
import { useConversationEntryIntent } from './useConversationEntryIntent';
import { visibleSavedHistoryDisplay } from './conversationSavedHistoryDisplay';

/** Reconcile the active model on route return, then apply an entry only after same-id restoration settles. */
export function useContinuousConversationEntry(
  store: ConversationSessions,
  context: ConversationEntryContext | undefined,
  session: ConversationSession,
  revision: number | undefined,
  current: boolean,
  ownsPresentation = current,
  reuseSessionPresentation = false,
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
    // A new native view of the active session is not a provider selection or model restore.
    if (reuseSessionPresentation && !selection.current.changed) return;
    const snapshot = store.getSnapshot();
    const active = snapshot.sessions.find(
      item => item.id === snapshot.activeId,
    );
    // The route kept its ownership, so only the app itself came back.
    const returned =
      synchronized.current?.store === store &&
      synchronized.current.revision === revision;
    if (returned && active && visibleSavedHistoryDisplay(active) !== undefined)
      return;
    // Backgrounding a still-owned scene is not route reentry. Do not replace
    // the current model lookup or transiently drop validated transcript rows.
    synchronized.current = { store, revision };
    // An explicit provider edit is a strict selection change, not a route return.
    const routeReturn = selection.current.changed
      ? undefined
      : 'restart-interrupted-initial-page';
    selection.current.changed = false;
    store
      .synchronizeModel(true, routeReturn, returned ? 'return' : undefined)
      .catch(() => {});
  }, [
    store,
    revision,
    current,
    ownsPresentation,
    runtimeActive,
    reuseSessionPresentation,
  ]);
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
