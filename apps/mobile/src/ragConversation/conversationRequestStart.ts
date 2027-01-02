import {
  matchesCurrentLocalFileDraft,
  type LocalFileDraftSnapshot,
} from './currentFileConversationTurn';
import {
  bindReturnedInput,
  suppressAutomaticComposerRestore,
  type ReturnedInput,
} from './conversationReturnedInput';
import {
  activityNotifier,
  createConversationActivity,
  type ConversationActivityTracker,
} from './conversationActivity';
import { createConversationTurnActivity } from './conversationTurnActivity';
import type { createConversationTurnRetention } from './conversationTurnRetention';
import { bindRequestCancel } from './conversationRequestIdentity';
import type { createConversationOrdinaryMemoryOwner } from './conversationOrdinaryMemoryOwner';
import { confirmedQuickChoiceId } from './conversationQuickChoicePreview';
import { t } from '../i18n';
import { getRagConversationCopy } from './copy';
import { requestError } from './conversationError';
import { conversationQuestionTitle } from './conversationQuestionTitle';
import { captureMessageInstant } from './conversationMessageTimestamp';
import type {
  ConversationSession,
  PendingTurn,
} from './conversationSessionTypes';

/** The app's transcript of what the user said on this turn. */
type SpokenQuestion = { readonly spokenQuestion: string };
export type TurnPrompt = string | SpokenQuestion;

export { isOverviewVisitSender } from './reportConversationSender';
/** Starts a composer turn or an explicit turn without exposing its prompt as a draft. */
export function prepareConversationRequest(
  session: ConversationSession,
  nextId: () => number,
  prompt?: TurnPrompt,
  hasPhoto = false,
  localFileDraft?: LocalFileDraftSnapshot,
  options?: {
    readonly directOverviewVisit?: boolean;
    readonly unsavedErrorIntent?: PendingTurn['requestIntent'];
  },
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
  const requestIntent = options?.directOverviewVisit
    ? ('visit-questions' as const)
    : explicitQuestion !== undefined &&
        !localFileDraft &&
        (question === t('conversationIntent.possibilities') ||
          session.entryIntent === 'possibilities')
      ? ('possibilities' as const)
      : ('conversation' as const);
  const request: PendingTurn = {
    question,
    userMessageId,
    requestIntent,
    ...(localFileDraft ? { localFileDraft } : {}),
    liveFinalResponseId: responseId,
    inputOrigin: prompt === undefined ? 'composer' : 'shortcut',
    get restorePromptToComposer() {
      return (
        restorePromptToComposer && !suppressAutomaticComposerRestore(request)
      );
    },
    saving: false,
    committed: false,
  };
  const change: Partial<ConversationSession> = {
    preparingQuickChoice: undefined,
    // Starting any new turn clears prior Overview visit failure and interruption suppression.
    overviewVisitFailure: undefined,
    dismissedOverviewInterruptionId: undefined,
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
    ...(session.unsavedCount
      ? requestError(copy.unsavedAnswersRemain(), 'save', {
          requestIntent:
            options?.unsavedErrorIntent ??
            (session.unsavedOverviewPossibilityTurnId
              ? 'possibilities'
              : 'conversation'),
        })
      : { error: '' }),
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

/** The optimistic request and its controller are attached together before publishing activity. */
export function beginConversationRequestOwner(
  owner: {
    controllers: Map<number, AbortController>;
    pendingTurns: Map<number, PendingTurn>;
    snapshots: Map<number, ConversationActivityTracker>;
    find: (id: number) => ConversationSession;
    update: (id: number, changes: Partial<ConversationSession>) => void;
    ordinaryMemory: ReturnType<typeof createConversationOrdinaryMemoryOwner>;
  },
  input: {
    id: number;
    start: NonNullable<ReturnType<typeof prepareConversationRequest>>;
    onOwner?: (cancel: () => boolean) => void;
    cancel: (id: number) => void;
    returnedInput?: ReturnedInput;
  },
) {
  const { id, start, onOwner, cancel, returnedInput } = input;
  const { request, responseId, change, memoryMode } = start;
  const { question, userMessageId } = request;
  const { controllers, pendingTurns, snapshots, ordinaryMemory, find, update } =
    owner;
  const currentFile = Boolean(request.localFileDraft);
  const controller = new AbortController();
  const { signal } = controller;
  const snapshot = createConversationActivity(id, responseId, userMessageId);
  snapshots.set(id, snapshot);
  controllers.set(id, controller);
  pendingTurns.set(id, request);
  const memory = currentFile
    ? undefined
    : ordinaryMemory.begin(id, question, signal, memoryMode);
  onOwner?.(bindRequestCancel(controllers, id, controller, cancel));
  const current = () => controllers.get(id) === controller && !signal.aborted;
  bindReturnedInput(
    returnedInput,
    request,
    current,
    controller,
    () => find(id),
    patch => update(id, patch),
  );
  update(id, { ...change, requestActivity: snapshot.getSnapshot() });
  return { controller, snapshot, memory, current };
}

/** Creates the per-request activity tracker wired to the session notifier. */
export function startConversationRequestActivity(
  owner: {
    find: (id: number) => ConversationSession;
    update: (id: number, change: Partial<ConversationSession>) => void;
  },
  input: {
    id: number;
    request: PendingTurn;
    responseId: number;
    current: () => boolean;
    retained?: ReturnType<typeof createConversationTurnRetention>;
    snapshot: ConversationActivityTracker;
  },
) {
  const { snapshot, ...rest } = input;
  return createConversationTurnActivity({
    ...rest,
    userMessageId: input.request.userMessageId,
    find: owner.find,
    update: owner.update,
    activity: snapshot,
    activityChanged: activityNotifier(
      input.current,
      owner.update,
      input.id,
      snapshot,
    ),
  });
}
