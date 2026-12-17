import { ownsAttachment } from './conversationAttachmentRoute';
import type { ConversationSessions } from './conversationSessionTypes';

/** Keep route ownership separate from recipient changes so Send cannot fall through. */
export function ownGeneratedMaterialPickerScope({
  store,
  id,
  enabled,
  entry,
  modelRevision,
  ticket,
  purpose,
  ignoreModel,
}: {
  store: ConversationSessions;
  id: number;
  enabled: boolean;
  entry?: () => boolean;
  modelRevision?: number;
  ticket: {
    readonly modelRevision?: number;
    readonly retired?: true;
    readonly sending?: AbortController;
  } | null;
  purpose?: 'display';
  ignoreModel: boolean;
}) {
  const snapshot = store.getSnapshot();
  const session = snapshot.sessions.find(s => s.id === id);
  return (
    enabled &&
    snapshot.activeId === id &&
    !!session &&
    !session.restoreFailed &&
    !session.quarantined &&
    !session.leaseRefreshRequired &&
    (!!ticket?.sending ||
      (purpose === 'display' && ticket?.retired === true) ||
      (!session.busy && !session.preparingSend)) &&
    (ignoreModel ||
      (modelRevision !== undefined &&
        (!ticket || ticket.modelRevision === modelRevision) &&
        !session.modelSelectionPending &&
        !session.modelSelectionFailed)) &&
    !session.dailyReport &&
    !session.entryIntent &&
    !store.directPhotoDrafts.read(id) &&
    store.photoDrafts.get(id).status === 'empty' &&
    ownsAttachment(store.directPhotoDrafts, entry, purpose)
  );
}
