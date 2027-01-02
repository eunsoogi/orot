import { t } from '../i18n';
import {
  conversationSessionErrorState,
  showsComposerNotice,
} from './conversationSessionErrorState';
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
 * photos, or held documents) move there. A completed or interrupted photo
 * failure stays with its original conversation unless returned photos are
 * moving with the composer.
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
  const hasPhotos = Boolean(held?.photos);
  const hasInput = Boolean(from.draft || hasPhotos || held?.documents);
  const carriedNotice =
    Boolean(from.error) &&
    ((from.errorSurface === 'composerPreflight' && hasInput) ||
      (hasPhotos && showsComposerNotice(from.errorSurface)));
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
    { ...editDraft(to, joined(to.draft, from.draft)), ...notice },
  );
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
  // After the transfer began, "not sent" would not be true.
  store.refuseSend(
    activeId,
    notice ??
      (started ? t('ragConversation.photo.imageInterrupted') : undefined),
    from === to && started ? 'acceptedPhotoFailure' : 'composerPreflight',
  );
  return true;
}
