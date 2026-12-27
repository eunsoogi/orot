import { moveLocalFileCitation } from './ephemeralLocalFileCitations';
import { conversationOutcomeText } from './conversationOutcomeText';
import { conversationQuestionTitle } from './conversationQuestionTitle';
import type { DisplayMessage } from './conversationDisplayMessage';
import type { SavedFileTurn } from './conversationFileTurnRetention';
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

/** Settle a file question. A saved one stays in the conversation like a typed
 * turn; one without storage stays in the view-only lane live photos use. */
export function currentFileConversationAnswer(
  session: ConversationSession,
  userMessageId: number,
  answerId: number,
  outcome: RagConversationOutcome,
  saved?: SavedFileTurn,
): Partial<ConversationSession> {
  const selected = session.messages.find(item => item.id === userMessageId);
  if (!selected) return {};
  const earlier = session.messages.filter(item => item !== selected);
  // The file is the answer's only source, so a deleted health record cannot
  // withdraw an answer that is already saved.
  if (session.pendingMessage?.withholdHealthBody && !saved)
    return { pendingMessage: null, messages: earlier };
  const reply: DisplayMessage = {
    id: answerId,
    role: 'assistant',
    content: conversationOutcomeText(outcome),
    answerCreatedAt: saved?.answerCreatedAt ?? new Date().toISOString(),
    overviewPlainFinal: true,
    ...(saved
      ? {
          attachedFile: saved.attachedFile,
          citations: [],
          healthSources: [],
          toolMessageId: saved.toolMessageId,
          ...(saved.committed ? { retainedTurnId: saved.toolMessageId } : {}),
        }
      : {}),
  };
  moveLocalFileCitation(outcome, reply);
  if (saved)
    return {
      pendingMessage: null,
      title: conversationQuestionTitle(
        session,
        selected.content,
        earlier.length > 0,
      ),
      messages: [
        ...session.messages.map(item =>
          item === selected
            ? {
                ...item,
                deliveryPending: false,
                localFilePrompt: undefined,
                attachedFile: saved.attachedFile,
              }
            : item,
        ),
        reply,
      ],
    };
  return {
    pendingMessage: null,
    messages: earlier,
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
