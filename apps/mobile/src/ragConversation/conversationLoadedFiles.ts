import type { ConversationAttachedFile } from './conversationAttachedFile';
import { conversationSessionErrorState } from './conversationSessionErrorState';
import type {
  ConversationSession,
  ConversationSnapshot,
} from './conversationSessionTypes';
import { opensLocalFileText } from './ephemeralLocalFileCitations';

type Files = Map<string, ConversationAttachedFile>;
type AwaitsSave = (id: number, turnId: string) => boolean;

/**
 * Keeps the source of a file answer open while the person stays in its
 * conversation, however often its rows are read again from storage. A row read
 * again is given back the metadata object that the file's text is bound to.
 * Only memory holds the text. It goes when the person leaves the conversation,
 * when its deletion can no longer be undone, or when its saved row is gone. An
 * answer whose save can still be retried has no row yet, so its text stays.
 */
export function createConversationLoadedFiles() {
  const loaded = new Map<number, Files>();
  const bind = (
    session: ConversationSession,
    change?: Partial<ConversationSession>,
    awaitsSave?: AwaitsSave,
  ) => {
    const files: Files = loaded.get(session.id) ?? new Map();
    const present = new Set<string>();
    let replaced = false;
    const own = <T extends { attachedFile?: ConversationAttachedFile }>(
      row: T,
      id: string | undefined,
    ): T => {
      const file = row.attachedFile;
      if (!file || !id) return row;
      present.add(id);
      if (opensLocalFileText(file)) files.set(id, file);
      const live = files.get(id);
      if (!live || live === file) return row;
      replaced = true;
      return { ...row, attachedFile: live };
    };
    const messages = session.messages.map(message =>
      own(message, message.toolMessageId),
    );
    const savedHistoryDisplay = session.savedHistoryDisplay?.map(item => {
      if (item.row.kind !== 'answer') return item;
      const row = own(item.row, item.row.id);
      return row === item.row ? item : { ...item, row };
    });
    // The transcript draws this session's saved rows from the joined reading.
    const joinedHistory = session.joinedHistory?.map(item => {
      const { entry } = item;
      if (entry.kind !== 'turn' || entry.earlier || entry.row.kind !== 'answer')
        return item;
      const row = own(entry.row, entry.row.id);
      return row === entry.row ? item : { ...item, entry: { ...entry, row } };
    });
    // A finished read of the whole conversation proves which rows are gone.
    if (change?.restoring === false && change.historyHasMore === false)
      for (const id of files.keys())
        if (!present.has(id) && !awaitsSave?.(session.id, id)) files.delete(id);
    if (files.size) loaded.set(session.id, files);
    else loaded.delete(session.id);
    return replaced
      ? { ...session, messages, savedHistoryDisplay, joinedHistory }
      : session;
  };
  const keep = (
    snapshot: ConversationSnapshot,
    change?: Partial<ConversationSession>,
    awaitsSave?: AwaitsSave,
  ): ConversationSnapshot => {
    const kept = new Set([snapshot.activeId]);
    for (let item = snapshot.deleted; item; item = item.previous ?? null)
      kept.add(item.session.id);
    for (const id of loaded.keys()) if (!kept.has(id)) loaded.delete(id);
    const active = snapshot.sessions.find(({ id }) => id === snapshot.activeId);
    const bound = active && bind(active, change, awaitsSave);
    return bound === active
      ? snapshot
      : {
          ...snapshot,
          sessions: snapshot.sessions.map(item =>
            item === active ? bound! : item,
          ),
        };
  };
  return {
    keep,
    update(
      snapshot: ConversationSnapshot,
      id: number,
      change: Partial<ConversationSession>,
      awaitsSave: AwaitsSave,
    ) {
      const next = conversationSessionErrorState.update(snapshot, id, change);
      // A streamed reply changes no saved row.
      return id === snapshot.activeId &&
        (change.messages || change.savedHistoryDisplay)
        ? keep(next, change, awaitsSave)
        : next;
    },
  };
}
