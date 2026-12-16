import type {
  ConversationSessionOptions,
  ConversationSnapshot,
  ConversationSession,
} from './conversationSessionTypes';
import { createConversationRetrySave } from './conversationRetrySave';
import type { createConversationSessionRequests } from './conversationSessionRequests';
import { conversationRestorationForOptions } from './conversationSessionRestoreState';
import { createConversationSessionAttachment } from './conversationSessionAttachment';
import { createConversationHistoryLoader } from './conversationHistoryLoader';
import { createConversationListedSessions } from './conversationListedSessions';

export function createConversationSessionReadPorts(input: {
  options: ConversationSessionOptions;
  requests: ReturnType<typeof createConversationSessionRequests>;
  find: (id: number) => ConversationSession;
  update: (id: number, change: Partial<ConversationSession>) => void;
  snapshot: () => ConversationSnapshot;
  apply: (next: ConversationSnapshot | null) => void;
  empty: () => ConversationSession;
  valid: () => boolean;
  lifecycle: () => number;
}) {
  const { options, find, update, snapshot, apply, empty, valid, lifecycle } =
    input;
  const restoration = conversationRestorationForOptions(options, find, update);
  const attachExisting = createConversationSessionAttachment({
    retention: options.retention,
    restoration,
    canRestore: Boolean(options.restoreSession),
    canHoldSavedDisplay: Boolean(options.readSavedHistoryDisplay),
    empty,
    snapshot,
    apply,
    valid,
  });
  const listed = createConversationListedSessions({
    options,
    restoration,
    empty,
    snapshot,
    apply,
    update,
    valid,
  });
  const history = createConversationHistoryLoader({
    options,
    // The saved display path never derives a title from content, so a row
    // needs nothing but its identity and time. Paths that title a session from
    // its restored turns keep restoring each saved conversation to list it.
    list:
      options.retention?.attachListed && options.readSavedHistoryDisplay
        ? listed.list
        : async (items, current) => {
            for (const item of items) {
              if (!current()) return;
              if (
                snapshot().sessions.some(
                  session =>
                    options.retention!.activeIdentity(session.id) === item.id,
                )
              )
                continue;
              await attachExisting(
                item.id,
                item.version,
                item.updatedAt,
                false,
              );
            }
          },
    snapshot,
    lifecycle,
    disposed: () => !valid(),
  });
  const retrySave = createConversationRetrySave({
    find,
    update,
    disposed: () => !valid(),
    requests: input.requests,
    restoration,
    options,
  });
  return {
    restoration,
    attachExisting,
    history: {
      loadHistory: history.first,
      loadMoreHistory: history.more,
      historyHasMore: history.hasMore,
      historyUnlisted: history.unlisted,
    },
    listed,
    retrySave,
  };
}
