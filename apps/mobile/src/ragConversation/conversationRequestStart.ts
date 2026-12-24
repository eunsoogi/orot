import {
  matchesCurrentLocalFileDraft,
  type LocalFileDraftSnapshot,
} from './currentFileConversationTurn';
import { confirmedQuickChoiceId } from './conversationQuickChoicePreview';
import { getRagConversationCopy } from './copy';
import { conversationQuestionTitle } from './conversationQuestionTitle';
import { captureMessageInstant } from './conversationMessageTimestamp';
import type {
  ConversationSession,
  PendingTurn,
} from './conversationSessionTypes';

export type ExplicitQuestion =
  string | { readonly failedQuestion: ConversationSession['messages'][number] };

/** The app's transcript of what the user said on this turn. */
type SpokenQuestion = { readonly spokenQuestion: string };
export type TurnPrompt = ExplicitQuestion | SpokenQuestion;

/** Starts a composer turn or an explicit turn without exposing its prompt as a draft. */
export function prepareConversationRequest(
  session: ConversationSession,
  nextId: () => number,
  prompt?: TurnPrompt,
  hasPhoto = false,
  localFileDraft?: LocalFileDraftSnapshot,
) {
  const spoken =
    typeof prompt === 'object' && 'spokenQuestion' in prompt
      ? prompt.spokenQuestion
      : undefined;
  const previous =
    typeof prompt === 'object' && 'failedQuestion' in prompt
      ? prompt.failedQuestion
      : undefined;
  if (
    previous &&
    (previous !== session.messages.at(-1) ||
      previous.role !== 'user' ||
      !previous.failed ||
      !previous.lookupRetry)
  )
    return null;
  const explicitQuestion =
    typeof prompt === 'string' ? prompt : (spoken ?? previous?.content);
  const question = (explicitQuestion ?? session.draft).trim();
  // An explicit retry must not consume text typed during the wait or preflight,
  // even if the user typed exactly the original question again.
  const restorePromptToComposer =
    explicitQuestion === undefined ||
    (previous?.lookupRetry?.restoredDraftRevision ===
      (session.draftEditRevision ?? 0) &&
      previous.content === question &&
      session.draft === question);
  if (
    (!question && !hasPhoto) ||
    (localFileDraft &&
      (hasPhoto || !matchesCurrentLocalFileDraft(session, localFileDraft))) ||
    session.busy ||
    session.restoring ||
    session.retryingSave ||
    (session.restoreAfterRetry && Boolean(session.unsavedCount)) ||
    session.restoreFailed ||
    session.quarantined
  )
    return null;

  const copy = getRagConversationCopy();
  const confirmedChoice = confirmedQuickChoiceId(
    session,
    explicitQuestion,
    question,
    hasPhoto,
  );
  const userMessageId = confirmedChoice ?? nextId();
  const responseId = nextId();
  const request: PendingTurn = {
    question,
    userMessageId,
    ...(localFileDraft ? { localFileDraft } : {}),
    liveFinalResponseId: responseId,
    // A retry owns the original input source even when a later edit owns the draft.
    inputOrigin:
      previous?.lookupRetry?.origin ??
      (prompt === undefined ? 'composer' : 'shortcut'),
    restorePromptToComposer,
    saving: false,
    committed: false,
  };
  const change: Partial<ConversationSession> = {
    preparingQuickChoice: undefined,
    ...(restorePromptToComposer ? { draft: '' } : {}),
    // A file question names the conversation only once it is saved.
    title: conversationQuestionTitle(
      session,
      question,
      localFileDraft !== undefined || session.messages.length > 0,
    ),
    messages: [
      ...session.messages.filter(
        message =>
          !(
            message.failed &&
            message.role === 'user' &&
            message.content === question
          ),
      ),
      {
        id: request.userMessageId,
        role: 'user',
        content: question,
        delivery: {
          submittedAt:
            restorePromptToComposer && !hasPhoto
              ? captureMessageInstant('submission', question)
              : new Date().toISOString(),
        },
        deliveryPending: true,
        ...(localFileDraft === undefined
          ? {}
          : {
              localFilePrompt: true,
              attachedFile: localFileDraft.attachedFile,
            }),
        ...(hasPhoto ? { photoAttached: true } : {}),
      },
    ],
    busy: true,
    error: session.unsavedCount ? copy.unsavedAnswersRemain() : '',
    // Loading is status, not a fabricated assistant reply. Only reviewed provider text
    // may populate the ephemeral first response when the model selects a tool.
    pendingMessage: {
      id: responseId,
      content: '',
      activity: copy.loading,
    },
  };
  const authored =
    spoken === undefined
      ? restorePromptToComposer && !hasPhoto
      : ('spoken' as const);
  const memoryMode =
    confirmedChoice === undefined ? authored : ('quick-choice' as const);
  return { request, responseId, change, copy, memoryMode };
}
