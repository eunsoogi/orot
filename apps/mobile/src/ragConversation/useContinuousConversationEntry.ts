import { useAppRuntimeActive } from '../appEntry/AppRuntimeActivation';
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { acceptedPhotoPresentation } from './acceptedPhotoPresentation';
import type {
  ConversationSession,
  ConversationSessions,
} from './conversationSessionTypes';
import type { ConversationEntryContext } from '../aiFeatures/integration/conversationIntent';
import { useConversationEntryIntent } from './useConversationEntryIntent';
import { visibleSavedHistoryDisplay } from './conversationSavedHistoryDisplay';

const routeReturn = 'restart-interrupted-initial-page';

/** A request is under way from its Send on, also while the Send is still being
 * checked: a second check of the model would take that Send back. */
const occupiedConversation = (session?: ConversationSession) =>
  Boolean(session?.preparingSend || session?.busy || session?.memoryHeld);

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
  /** A return whose model check waits for the request that is under way. */
  const waiting = useRef(false);
  const photo = acceptedPhotoPresentation(store.directPhotoDrafts);
  // A photo message runs beside the session: neither busy nor preparing.
  const photoSession = useSyncExternalStore(photo.subscribe, photo.getRunning);
  const occupied = occupiedConversation(session) || photoSession === session.id;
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
    if (
      !waiting.current &&
      synchronized.current?.store === store &&
      synchronized.current.revision === revision &&
      active &&
      visibleSavedHistoryDisplay(active) !== undefined
    )
      return;
    // The check replaces the owner of the request, which would drop the memory
    // that the request or its answer still holds. Only the person's own change
    // of the model checks at once; a return checks when nothing is open.
    if (
      !selection.current.changed &&
      (occupiedConversation(active) ||
        (active && photo.getRunning() === active.id)) &&
      store.selectionUnchanged?.() !== false
    ) {
      waiting.current = true;
      return;
    }
    waiting.current = false;
    // Backgrounding a still-owned scene is not route reentry. Do not replace
    // the current model lookup or transiently drop validated transcript rows.
    synchronized.current = { store, revision };
    // An explicit provider edit is a strict selection change, not a route return.
    const recovery = selection.current.changed ? undefined : routeReturn;
    selection.current.changed = false;
    store.synchronizeModel(true, recovery).catch(() => {});
  }, [
    store,
    revision,
    current,
    ownsPresentation,
    photo,
    runtimeActive,
    reuseSessionPresentation,
  ]);
  useEffect(() => {
    if (occupied || !waiting.current || !runtimeActive || !current) return;
    waiting.current = false;
    synchronized.current = { store, revision };
    store.synchronizeModel(true, routeReturn).catch(() => {});
  }, [store, revision, occupied, current, runtimeActive]);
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
