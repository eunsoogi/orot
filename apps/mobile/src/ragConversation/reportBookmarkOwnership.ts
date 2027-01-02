import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import { AppState } from 'react-native';
import type { ConversationSessions } from './conversationSessions';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';
import type { SubscribeRootConversationVisibility } from './ConversationSessionsContext';

export type ReportBookmarkVisibility = (() => boolean) &
  Partial<{
    readonly route: NavigationRouteOwnership;
    readonly routeOwnsDraft: () => boolean;
    readonly subscribeRoot: SubscribeRootConversationVisibility;
  }>;

/** The positive owner snapshot never becomes valid again after leaving its
 * scope. A matching restored draft or selected session cannot revive it. */
export function captureReportBookmarkOwner(input: {
  readonly store: ConversationSessions;
  readonly sessionId: number;
  readonly current?: ReportBookmarkVisibility;
  readonly mounted?: () => boolean;
  readonly allowDraftChanges?: boolean;
  readonly allowOwnSend?: boolean;
  /** A stored card can read under the same already admitted display lease. */
  readonly keepAdmittedDisplay?: boolean;
  readonly parkDisplay?: () => boolean;
  /** The person already sent the request. It needs its screen only at that
   * moment: another screen, another app, a new draft or the next message does
   * not end it. */
  readonly sent?: boolean;
  readonly onLost?: () => void;
}) {
  const { store, sessionId, current } = input;
  const route = current?.route;
  const original = store
    .getSnapshot()
    .sessions.find(row => row.id === sessionId);
  const captured = store.savedReportLease(sessionId);
  const selection =
    store.captureSentSaveSelection?.() ?? store.selectionUnchanged;
  let invalidated = false;
  let started = false;
  const cleanups: Array<() => void> = [];
  /** The conversation is still the stored one, also after the request ended. */
  const stored = () => {
    const now = store.savedReportLease(sessionId);
    return Boolean(
      captured && now?.id === captured.id && now.version === captured.version,
    );
  };
  /** Takes the sent command out of the input, but never what the person has
   * written there since. */
  const clearCommand = () => {
    if (!original) return;
    const session = store
      .getSnapshot()
      .sessions.find(row =>
        original.draftIdentity
          ? row.draftIdentity === original.draftIdentity
          : row.id === sessionId &&
            row.draftEditRevision === original.draftEditRevision,
      );
    if (session?.draft === original.draft && session.draft)
      store.setDraft(session.id, '');
  };
  const stillCurrent = () => {
    const { activeId, sessions } = store.getSnapshot();
    const session = sessions.find(row => row.id === sessionId);
    return Boolean(
      original &&
      captured &&
      session &&
      (started || activeId === sessionId) &&
      (started ||
        input.allowDraftChanges ||
        session.draftEditRevision === original.draftEditRevision) &&
      (started ||
        input.allowDraftChanges ||
        input.allowOwnSend ||
        session.draft === original.draft) &&
      stored() &&
      !session.quarantined &&
      !session.restoring &&
      // The sent save writes a stored original without the model, even if
      // the refresh started on return is still pending or fails.
      (started ||
        (input.keepAdmittedDisplay &&
          session.modelSelectionKeepsDisplay &&
          session.modelSelectionDisplayCurrent?.() === true) ||
        (!session.modelSelectionFailed &&
          (!session.modelSelectionPending ||
            (input.allowOwnSend &&
              session.preparingSend &&
              session.modelSelectionKeepsDisplay)))) &&
      !session.leaseRefreshRequired &&
      (started ||
        input.allowDraftChanges ||
        input.allowOwnSend ||
        (!session.busy && !session.preparingSend)) &&
      (started || onScreen()),
    );
  };
  const onScreen = () =>
    (input.mounted?.() ?? true) &&
    (route?.isCurrent() ?? true) &&
    ((AppState.currentState === 'active' && (current?.() ?? true)) ||
      ((AppState.currentState === 'inactive' ||
        AppState.currentState === 'background') &&
        input.parkDisplay?.() === true &&
        current?.routeOwnsDraft?.() !== false));
  const close = () => {
    invalidated = true;
    for (const cleanup of cleanups.splice(0)) cleanup();
  };
  const revoke = () => {
    if (invalidated) return;
    close();
    input.onLost?.();
  };
  const check = () => {
    if (!invalidated && !stillCurrent()) revoke();
    return !invalidated;
  };
  const track = (unsubscribe: (() => void) | undefined) => {
    if (!unsubscribe) return;
    if (invalidated) unsubscribe();
    else cleanups.push(unsubscribe);
  };
  const owner = {
    current: check,
    mayWrite: () => check() && selection?.() !== false,
    stored,
    clearCommand,
    close,
  };
  if (!check()) return owner;
  started = input.sent === true;
  track(store.subscribe(check));
  if (started) return owner;
  track(route?.subscribe(check));
  track(
    current?.subscribeRoot?.(visible => {
      if (!visible) revoke();
    }),
  );
  const appState = subscribeToAppStateChanges(state => {
    if (state === 'active') return;
    if (
      (state === 'inactive' || state === 'background') &&
      input.parkDisplay?.()
    )
      check();
    else revoke();
  });
  track(() => appState.remove());
  return owner;
}
