import { t } from '../i18n';
import { conversationSessionErrorState } from './conversationSessionErrorState';
import type {
  ConversationSessionOptions,
  ConversationSessions,
  ConversationSnapshot,
} from './conversationSessionTypes';

/** The existing text for a Send that did not start. */
export const messageNotSent = () => ({
  error: t('ragConversation.preflight.failed'),
  errorSurface: 'composerPreflight' as const,
});

/** Text that already waits stays first; what comes along starts a new line. */
const joined = (waiting: string, carried: string) =>
  waiting && carried ? `${waiting}\n${carried}` : waiting || carried;

/** The app shows one conversation with one composer. When another conversation becomes the current one,
 * its unsent text and the notice about it move there. Nothing is sent. A
 * deleted conversation is no longer listed, so its text does not move. */
export function carryUnsentText(
  options: Pick<ConversationSessionOptions, 'continuousSession'>,
  previous: ConversationSnapshot,
  next: ConversationSnapshot,
): ConversationSnapshot {
  if (!options.continuousSession) return next;
  const from = next.sessions.find(item => item.id === previous.activeId);
  const to = next.sessions.find(item => item.id === next.activeId);
  if (!from || !to || from === to || from.quarantined) return next;
  const notice = from.errorSurface
    ? { error: from.error, errorSurface: from.errorSurface }
    : from.preparingSend
      ? messageNotSent()
      : undefined;
  if (!from.draft && !notice) return next;
  const { editDraft, update } = conversationSessionErrorState;
  return update(
    update(next, from.id, {
      ...editDraft(from, ''),
      ...(from.errorSurface ? { error: '' } : {}),
    }),
    to.id,
    { ...editDraft(to, joined(to.draft, from.draft)), ...notice },
  );
}

/** A photo message that a new check of the model or another current conversation
 * stopped returns to the composer with its text. Call this while its outgoing
 * row still exists. */
export function returnStoppedPhoto(
  store: ConversationSessions,
  sessionId: number,
  images: readonly string[],
) {
  const { activeId, sessions } = store.getSnapshot();
  const from = sessions.find(item => item.id === sessionId);
  const to = sessions.find(item => item.id === activeId);
  const outgoing = from?.currentDisplayMessages?.find(
    message => message.photoAttached && message.deliveryPending,
  );
  if (!store.continuous || !from || !to || !outgoing) return false;
  // Stop by the person, or leaving the app, has its own handling.
  if (from === to && !from.modelSelectionPending) return false;
  store.setDraft(activeId, joined(to.draft, outgoing.content));
  store.directPhotoDrafts.restore(activeId, images);
  // After the transfer began, "not sent" would not be true.
  if (from.directPhotoActivityId !== outgoing.id) store.refuseSend(activeId);
  else store.setError(activeId, t('ragConversation.photo.imageInterrupted'));
  return true;
}
