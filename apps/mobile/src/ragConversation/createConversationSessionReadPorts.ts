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
import { createSavedTitleRefresh } from './conversationSavedTitle';
import { createEarlierContinuation } from './earlierContinuation';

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
  const refreshTitles = createSavedTitleRefresh({
    options,
    snapshot,
    update,
    valid,
  });
  const attach = createConversationSessionAttachment({
    retention: options.retention,
    restoration,
    canRestore: Boolean(options.restoreSession),
    canHoldSavedDisplay: Boolean(options.readSavedHistoryDisplay),
    empty,
    snapshot,
    apply,
    valid,
  });
  // A conversation opened outside History shows the title History lists for it.
  const attachExisting: typeof attach = async (...args) => {
    const id = await attach(...args);
    if (options.readSavedHistoryDisplay)
      await refreshTitles(id).catch(() => {});
    return id;
  };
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
    // The saved display path lists each row with its saved title. Paths that
    // title a session from its restored turns keep restoring each saved
    // conversation to list it.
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
      ...createEarlierContinuation({
        options,
        snapshot,
        update,
        valid,
        attach: ({ id, version }, createdAt) =>
          attachExisting(id, version, createdAt, false),
        resume: input.requests.resumeCold,
      }),
      loadHistory: history.first,
      loadMoreHistory: history.more,
      historyHasMore: history.hasMore,
      historyUnlisted: history.unlisted,
    },
    listed: {
      ...listed,
      refreshTitles: () => refreshTitles(),
      /** Another conversation opens, so the model context of the last one ends. */
      open(id: number) {
        options.releaseLiveContext?.();
        listed.open(id);
      },
    },
    retrySave,
  };
}
