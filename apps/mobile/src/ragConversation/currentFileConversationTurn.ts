import { moveLocalFileCitation } from './ephemeralLocalFileCitations';
import { conversationOutcomeText } from './conversationOutcomeText';
import type { RagConversationOutcome } from './outcome';
import type {
  ConversationSender,
  ConversationSession,
  PendingTurn,
} from './conversationSessionTypes';

export type LocalFileDraftSnapshot = NonNullable<PendingTurn['localFileDraft']>;

export function matchesCurrentLocalFileDraft(
  session: ConversationSession | undefined,
  expected: LocalFileDraftSnapshot,
) {
  return Boolean(
    session &&
    session.draft === expected.text &&
    (session.draftEditRevision ?? 0) === expected.editRevision,
  );
}

const senders = new WeakMap<ConversationSender, LocalFileDraftSnapshot>();

/** A composer-only capability; a retry, a model, and cold history cannot issue it. */
export function currentFileConversationSender(
  sender: ConversationSender,
  exactDraft: LocalFileDraftSnapshot,
) {
  senders.set(sender, exactDraft);
  return sender;
}

export function currentFileConversationDraft(sender: ConversationSender) {
  return senders.get(sender);
}

/** Move the exact prompt and answer to the same protected view-only lane used by live photo replies. */
export function currentFileConversationAnswer(
  session: ConversationSession,
  userMessageId: number,
  answerId: number,
  outcome: RagConversationOutcome,
): Partial<ConversationSession> {
  const selected = session.messages.find(item => item.id === userMessageId);
  if (!selected) return {};
  const messages = session.messages.filter(item => item !== selected);
  if (session.pendingMessage?.withholdHealthBody)
    return { pendingMessage: null, messages };
  const reply: ConversationSession['messages'][number] = {
    id: answerId,
    role: 'assistant',
    content: conversationOutcomeText(outcome),
    answerCreatedAt: new Date().toISOString(),
    overviewPlainFinal: true,
  };
  moveLocalFileCitation(outcome, reply);
  return {
    pendingMessage: null,
    messages,
    currentDisplayMessages: [
      ...(session.currentDisplayMessages ?? []),
      { ...selected, deliveryPending: false },
      reply,
    ].sort((a, b) => a.id - b.id),
  };
}

/** Drop this exact transient request, preserve newer typing, and never create a retry row. */
export function retiredFileConversationTurn(
  session: ConversationSession,
  request: PendingTurn,
): Partial<ConversationSession> {
  const draft = request.localFileDraft;
  return {
    pendingMessage: null,
    messages: session.messages.filter(
      item => item.id !== request.userMessageId,
    ),
    ...(draft && (session.draftEditRevision ?? 0) === draft.editRevision
      ? { draft: draft.text }
      : {}),
  };
}
