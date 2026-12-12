import type { ConversationSession } from './conversationSessionTypes';

/** Live text and photo lanes share the store's local message ordinal. Keep a
 * newer non-plain outcome as a barrier rather than resurfacing an older bubble. */
export function latestOverviewDisplayMessage(
  session: Pick<ConversationSession, 'messages' | 'currentDisplayMessages'>,
) {
  const text = session.messages.at(-1);
  const photo = session.currentDisplayMessages?.at(-1);
  return photo && (!text || photo.id > text.id) ? photo : text;
}

export function canPaintOverviewDirectPhoto(
  session: Pick<
    ConversationSession,
    'leaseRefreshRequired' | 'quarantined' | 'restoreFailed' | 'restoring'
  >,
) {
  return (
    !session.leaseRefreshRequired &&
    !session.quarantined &&
    !session.restoreFailed &&
    !session.restoring
  );
}

/** Only the photo row admitted to the current request can appear in Overview. */
export function pendingOverviewDirectPhoto(
  session: Pick<
    ConversationSession,
    | 'busy'
    | 'currentDisplayMessages'
    | 'directPhotoActivityId'
    | 'leaseRefreshRequired'
    | 'quarantined'
    | 'restoreFailed'
    | 'restoring'
  >,
) {
  const row = session.currentDisplayMessages?.at(-1);
  if (
    !session.busy &&
    canPaintOverviewDirectPhoto(session) &&
    session.directPhotoActivityId !== undefined &&
    row?.id === session.directPhotoActivityId &&
    row.role === 'user' &&
    row.deliveryPending === true &&
    row.photoAttached === true
  )
    return row;
}
