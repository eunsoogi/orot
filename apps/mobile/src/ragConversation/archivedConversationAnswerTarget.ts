import { currentConversationMessages } from './currentConversationMessages';
import type { DisplayMessage } from './ConversationMessage';
import type { ConversationSession } from './conversationSessionTypes';
import {
  savedHistoryTranscript,
  visibleSavedHistoryDisplay,
} from './conversationSavedHistoryDisplay';

export type ArchivedConversationAnswerTarget = Readonly<{
  id: string;
  current: () => boolean;
  /** The displayed answer and its owner are still the same, even after the
   * request stopped or while the app is away. Without it, `current` decides. */
  sameTarget?: () => boolean;
  matches: (protectedAnswer: string) => boolean;
}>;

/** Skip trailing failed answer-memory attempts (with or without their user
 * row) so retry still resolves the original completed answer before them. */
export function withoutTrailingUnsavedAnswerAttempts(
  messages: readonly DisplayMessage[],
): readonly DisplayMessage[] {
  let end = messages.length;
  while (end > 0) {
    const last = messages[end - 1];
    if (last?.role !== 'assistant' || !last.unsavedAnswerMemory) break;
    end -= 1;
    if (end > 0 && messages[end - 1]?.role === 'user') end -= 1;
  }
  return end === messages.length ? messages : messages.slice(0, end);
}

function ownsOrdinaryPreviousAnswer(
  tail: DisplayMessage | undefined,
  retainedId: string | undefined,
) {
  return (
    !!retainedId &&
    tail?.role === 'assistant' &&
    tail.retainedTurnId === retainedId &&
    !tail.incomplete &&
    !tail.streaming &&
    tail.completion !== 'partial' &&
    !tail.localClarification &&
    !tail.historyUnavailable &&
    !tail.unsavedAnswerMemory &&
    !tail.dailyReport &&
    !tail.healthSummary &&
    !tail.healthPattern &&
    !tail.healthPatternResult &&
    !tail.visitQuestions &&
    !tail.visitQuestionsUnavailable &&
    !tail.submittedInput &&
    !tail.directPhotoReply &&
    !tail.savedPossibilityNarrative &&
    !tail.archivedVisitBookmark &&
    !tail.savedHistoryDisplayOnly &&
    !tail.interruptionReason
  );
}

/** Restore display rows are not send context. Capture only the latest exact
 * visible identity and a local comparison, never append their prose to history.
 * null blocks the action; undefined leaves an ordinary live target alone. */
export function archivedConversationAnswerTarget(input: {
  session: ConversationSession;
  find: () => ConversationSession | undefined;
  lease: () => { id: string; version: number } | null | undefined;
  current: () => boolean;
  /** Like `current`, but a stop of the request does not end it. */
  sameOwner?: () => boolean;
  currentUserId?: number;
  priorRetainedAnswerId?: string;
}): ArchivedConversationAnswerTarget | null | undefined {
  const { session } = input;
  const previous = currentConversationMessages(session).filter(
    message => message.id !== input.currentUserId,
  );
  // Do not let the retained-history collector skip over a newer visible row
  // and lend the older answer's valid storage identity to this user request.
  if (session.savedHistoryDisplay === undefined)
    return ownsOrdinaryPreviousAnswer(
      withoutTrailingUnsavedAnswerAttempts(previous).at(-1),
      input.priorRetainedAnswerId,
    )
      ? undefined
      : null;
  const visible = visibleSavedHistoryDisplay(session);
  const lease = input.lease();
  if (!visible || !lease || !input.current()) return null;
  const tail = withoutTrailingUnsavedAnswerAttempts(
    savedHistoryTranscript(visible, previous),
  ).at(-1);
  if (tail && !tail.savedHistoryDisplayOnly && !tail.continuedInPlace)
    return ownsOrdinaryPreviousAnswer(tail, input.priorRetainedAnswerId)
      ? undefined
      : null;
  const displayed = visible.find(item => item.answerId === tail?.id);
  if (!displayed) return null;
  const { row } = displayed;
  // Its row was read before it was answered, so the answer is on the message.
  const continued =
    tail?.continuedInPlace && ownsOrdinaryPreviousAnswer(tail, row.id)
      ? tail.content
      : undefined;
  if (
    continued === undefined &&
    (row.kind !== 'answer' ||
      !row.question ||
      !row.answer.trim() ||
      row.partial ||
      row.unsavedAnswerMemory ||
      row.directPhoto ||
      row.savedPossibilityNarrative ||
      row.interruptionReason ||
      row.healthSummary ||
      row.healthPattern ||
      row.dailyReport ||
      row.archivedVisitBookmark)
  )
    return null;
  const { id, version } = lease;
  const answer = continued ?? (row.kind === 'answer' ? row.answer : '');
  const shownFor = (owner: () => boolean) => () => {
    const active = input.lease();
    const latest = input.find();
    if (!owner() || !latest || active?.id !== id || active.version !== version)
      return false;
    const shown = visibleSavedHistoryDisplay(latest);
    if (!shown?.includes(displayed)) return false;
    const beforeRequest = currentConversationMessages(latest).filter(
      message => message.id !== input.currentUserId,
    );
    return (
      withoutTrailingUnsavedAnswerAttempts(
        savedHistoryTranscript(shown, beforeRequest),
      ).at(-1)?.id === displayed.answerId
    );
  };
  return {
    id: row.id,
    matches: protectedAnswer => protectedAnswer === answer,
    current: shownFor(input.current),
    ...(input.sameOwner ? { sameTarget: shownFor(input.sameOwner) } : {}),
  };
}
