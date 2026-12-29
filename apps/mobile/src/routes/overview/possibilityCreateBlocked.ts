import { AppState } from 'react-native';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import type { ConversationSession } from '../../ragConversation/conversationSessionTypes';
import {
  canSelectConversationChoice,
  overviewChoiceOptions as keepDrafts,
} from '../../ragConversation/selectConversationChoice';
import { overviewModelRecheck } from './overviewModelRecheck';

export type PossibilityCreateBlocked =
  'model' | 'connection' | 'restore' | 'unsaved' | 'answering' | 'saving';

/** Why the live conversation itself cannot take a new request now, so the
 * widget states it, with the recovery that actually clears it. Unsent drafts
 * never block it. Undefined while a model or history is still loading. */
export function possibilityCreateBlocked(
  store: ConversationSessions,
  session: ConversationSession | undefined,
): PossibilityCreateBlocked | undefined {
  if (!session || session.dailyReport) return undefined;
  const rechecking = overviewModelRecheck(store).read();
  if (session.modelSelectionFailed) return rechecking ? undefined : 'model';
  if (session.modelSelectionPending || session.restoring) return undefined;
  // A lease refresh (also after a restore retry that succeeded) or an
  // isolated session clears only through a new conversation selection.
  if (session.leaseRefreshRequired || session.quarantined) return 'connection';
  if (session.restoreFailed) return 'restore';
  if (session.retryingSave) return 'saving';
  if (session.busy || session.preparingSend) return 'answering';
  if (session.restoreAfterRetry && session.unsavedCount) return 'unsaved';
  return canSelectConversationChoice(store, session, keepDrafts)
    ? undefined
    : 'answering';
}

/** The conversation is still starting, so nothing is known against a creation.
 * The action keeps its normal look and holds a press until this ends. */
export function overviewCreateUndecided(
  store: ConversationSessions,
  session: ConversationSession | undefined,
) {
  return (
    !session ||
    (Boolean(
      session.modelSelectionPending ||
      session.restoring ||
      session.modelSelectionFailed,
    ) &&
      !session.busy &&
      !session.preparingSend &&
      !session.dailyReport &&
      !possibilityCreateBlocked(store, session))
  );
}

export function possibilityCreateRecovery(
  store: ConversationSessions,
  session: ConversationSession | undefined,
  blocked: PossibilityCreateBlocked | undefined,
  canAct?: () => boolean,
) {
  if (!session) return undefined;
  const owns = () =>
    AppState.currentState === 'active' &&
    canAct?.() !== false &&
    store.getSnapshot().activeId === session.id;
  if (blocked === 'model' && store.supportsOwnedReportLease)
    return () => {
      if (owns()) store.recoverReportSelection(session.id).catch(() => {});
    };
  if (blocked === 'connection' || blocked === 'model')
    return () => {
      if (owns()) store.synchronizeModel(true).catch(() => {});
    };
  if (blocked === 'restore')
    return () => {
      if (owns()) store.retryRestore(session.id).catch(() => {});
    };
  if (blocked === 'unsaved')
    return () => {
      if (owns()) store.retrySave(session.id).catch(() => {});
    };
  return undefined;
}
