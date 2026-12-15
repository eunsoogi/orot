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
  const loadHistory = createConversationHistoryLoader({
    options,
    attach: attachExisting,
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
  return { restoration, attachExisting, loadHistory, retrySave };
}
