import { t } from '../i18n';
import { conversationSessionErrorState } from './conversationSessionErrorState';
import type { DirectPhotoSendAction } from './directPhotoSendAction';
import type {
  ConversationSession,
  ConversationSessionOptions,
  ConversationSessions,
  ConversationSnapshot,
} from './conversationSessionTypes';

/** The existing text for a Send that did not start, or the given reason. */
export const messageNotSent = (
  reason = t('ragConversation.preflight.failed'),
  surface: NonNullable<
    ConversationSession['errorSurface']
  > = 'composerPreflight',
) => ({
  error: reason,
  errorSurface: surface,
});

/** Text that already waits stays first; what comes along starts a new line. */
export const joined = (waiting: string, carried: string) =>
  waiting && carried ? `${waiting}\n${carried}` : waiting || carried;

/** The app shows one conversation with one composer. When another conversation
 * becomes current, unsent text and preflight notices with unsent input (text,
 * photos, or held documents) move there. Once a photo was accepted, its
 * terminal error belongs to the originating conversation, even if genuinely
 * unsent input follows the shared composer.
 * Nothing is sent. The text of a deleted conversation does not move. */
export function carryUnsentText(
  options: Pick<ConversationSessionOptions, 'continuousSession'>,
  previous: ConversationSnapshot,
  next: ConversationSnapshot,
  onCarry?: (from: ConversationSession, to: ConversationSession) => void,
  held?: { readonly photos?: boolean; readonly documents?: boolean },
): ConversationSnapshot {
  if (!options.continuousSession) return next;
  const from = next.sessions.find(item => item.id === previous.activeId);
  const to = next.sessions.find(item => item.id === next.activeId);
  if (!from || !to || from === to || from.quarantined) return next;
  const hasInput = Boolean(from.draft || held?.photos || held?.documents);
  const carriedNotice =
    Boolean(from.error) &&
    from.errorSurface === 'composerPreflight' &&
    hasInput;
  const notice = carriedNotice
    ? { error: from.error, errorSurface: 'composerPreflight' as const }
    : from.preparingSend
      ? messageNotSent()
      : undefined;
  if (!from.draft && !notice) return next;
  onCarry?.(from, to);
  const { editDraft, update } = conversationSessionErrorState;
  return update(
    update(next, from.id, {
      ...editDraft(from, '', true),
      ...(carriedNotice ? { error: '' } : {}),
    }),
    to.id,
    { ...editDraft(to, joined(to.draft, from.draft), true), ...notice },
  );
}

/** Classify an existing cancellation as selection/authority withdrawal, not
 * a failure of the accepted transport. An unresolved selection check can end
 * the unleased prompt itself; a settled change must leave the original owner.
 * No route-only switch or removed/quarantined origin proves withdrawal. */
export function photoDraftWithdrawal(
  store: Pick<ConversationSessions, 'getSnapshot' | 'selectionUnchanged'>,
  sessionId: number,
  promptLost = false,
) {
  const { activeId, sessions } = store.getSnapshot();
  const origin = sessions.find(item => item.id === sessionId);
  return Boolean(
    origin &&
    !origin.quarantined &&
    (store.selectionUnchanged?.() === false ||
      (origin.modelSelectionPending && (promptLost || activeId !== sessionId))),
  );
}

/** The existing Send-loss predicate is unchanged; only explicit selection
 * withdrawal returns its local draft instead of ending a terminal request. */
export function cancelPhotoOnLostOwner(
  {
    store,
    sessionId,
    action,
  }: {
    store: Pick<ConversationSessions, 'getSnapshot' | 'selectionUnchanged'>;
    sessionId: number;
    action: Pick<DirectPhotoSendAction, 'controller' | 'withdraw'>;
  },
  retained: () => boolean,
  promptLost: () => boolean,
) {
  return () => {
    const lost = promptLost();
    if (retained() && !lost) return;
    if (photoDraftWithdrawal(store, sessionId, lost)) action.withdraw();
    else action.controller.abort();
  };
}

/** A photo message returns to the composer with its text when a new check of the
 * model or another current conversation stopped it, or when its Send knows that
 * it was not stopped by the person (`returns`): a new composer took over, the
 * selection, account or consent of the transfer changed, the app was left, the
 * device locked, or the request failed meanwhile. `notice` is the reason that the
 * Send knows. Call this while its outgoing row still exists. */
export function returnStoppedPhoto(
  store: ConversationSessions,
  sessionId: number,
  images: readonly string[],
  returns: boolean,
  notice?: string,
  restoreDraft = true,
  keepsPhotos = true,
) {
  const { activeId, sessions } = store.getSnapshot();
  const from = sessions.find(item => item.id === sessionId);
  const to = sessions.find(item => item.id === activeId);
  const outgoing = from?.currentDisplayMessages?.find(
    message => message.photoAttached && message.deliveryPending,
  );
  if (!store.continuous || !from || !to || !outgoing) return false;
  // Stop by the person has its own handling.
  if (from === to && !from.modelSelectionPending && !returns) return false;
  // Keep edited or intentionally cleared text in the same conversation;
  // another conversation still receives carried unsent text.
  if (from !== to || restoreDraft)
    store.restoreDraft(activeId, joined(to.draft, outgoing.content));
  // Storage rejection after a model reply does not re-attach sent photos.
  if (keepsPhotos) store.directPhotoDrafts.restore(activeId, images);
  const started = from.directPhotoActivityId === outgoing.id;
  // Withdrawals have no explicit terminal reason: the unsent input and its
  // interruption warning return to the shared composer after owner, model,
  // account or consent changes. Stop/failure has its own reason and belongs
  // to the accepted request. Already answered photos no longer return.
  const withdrawnDraft = returns && notice === undefined && keepsPhotos;
  const terminal = started && !withdrawnDraft;
  store.refuseSend(
    terminal ? sessionId : activeId,
    notice ??
      (started ? t('ragConversation.photo.imageInterrupted') : undefined),
    terminal ? 'acceptedPhotoFailure' : 'composerPreflight',
  );
  return true;
}
