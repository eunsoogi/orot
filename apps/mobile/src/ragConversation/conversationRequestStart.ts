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

/** The app's transcript of what the user said on this turn. */
type SpokenQuestion = { readonly spokenQuestion: string };
export type TurnPrompt = string | SpokenQuestion;

/** Starts a composer turn or an explicit turn without exposing its prompt as a draft. */
export function prepareConversationRequest(
  session: ConversationSession,
  nextId: () => number,
  prompt?: TurnPrompt,
  hasPhoto = false,
  localFileDraft?: LocalFileDraftSnapshot,
) {
  const explicitQuestion =
    typeof prompt === 'object' ? prompt.spokenQuestion : prompt;
  const question = (explicitQuestion ?? session.draft).trim();
  const restorePromptToComposer = explicitQuestion === undefined;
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
    inputOrigin: prompt === undefined ? 'composer' : 'shortcut',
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
    typeof prompt === 'object'
      ? ('spoken' as const)
      : restorePromptToComposer && !hasPhoto;
  const memoryMode =
    confirmedChoice === undefined ? authored : ('quick-choice' as const);
  return { request, responseId, change, copy, memoryMode };
}
