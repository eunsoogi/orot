import { retiredFileConversationTurn } from './currentFileConversationTurn';
import { getRagConversationFailureCopy } from './copy';
import {
  conversationEvidenceRejectsDraft,
  type RagConversationFailureKind,
  type RagConversationOutcome,
} from './outcome';
import type {
  ConversationSession,
  PendingTurn,
} from './conversationSessionTypes';

/** Recover the composer while keeping terminally rejected output out of the transcript. */
export function conversationFailureReporter(
  find: (id: number) => ConversationSession,
  update: (id: number, change: Partial<ConversationSession>) => void,
  request: PendingTurn,
  retain: (id: number, activity: string) => void,
  id: number,
) {
  const draftRevision = find(id).draftEditRevision ?? 0;
  return (
    failure:
      | RagConversationFailureKind
      | Extract<RagConversationOutcome, { status: 'failure' }>,
    partialCopy?: string,
    rejectedOpeningTurnId?: string,
    interruptedVisit?: ConversationSession['messages'],
  ) => {
    const kind = typeof failure === 'string' ? failure : failure.kind;
    const failureCopy = getRagConversationFailureCopy(kind);
    if (request.localFileDraft)
      return update(id, {
        ...retiredFileConversationTurn(find(id), request),
        error: failureCopy,
      });
    if (kind === 'provider_answer_stalled') {
      // Discard the whole pending row, including its tools and any reviewed opening.
      return restoreFailedPrompt(
        find,
        update,
        id,
        request.question,
        request.userMessageId,
        failureCopy,
        false,
        request.restorePromptToComposer &&
          (find(id).draftEditRevision ?? 0) === draftRevision,
        request.inputOrigin,
      );
    }
    if (interruptedVisit) {
      const { messages } = find(id);
      const response = interruptedVisit.at(-1);
      const question = interruptedVisit.at(-2);
      // Before retention starts, the attempt owns only its optimistic prompt.
      // Restore the exact recovery pair even if dispatch hid the failed prompt.
      if (
        response &&
        question?.role === 'user' &&
        messages.at(-2) === response &&
        messages.at(-1)?.id === request.userMessageId
      ) {
        const earlier = messages
          .slice(0, -2)
          .filter(row => row.id !== question.id);
        update(id, {
          pendingMessage: null,
          messages: [...earlier, question, response],
          error: failureCopy,
        });
        return;
      }
    }
    if (
      kind === 'validation_failed' ||
      kind === 'provider_response_malformed' ||
      kind === 'provider_output_length' ||
      kind === 'required_evidence_tool_missing' ||
      kind === 'provider_refused' ||
      kind === 'protected_memory_not_saved' ||
      (typeof failure !== 'string'
        ? conversationEvidenceRejectsDraft(failure)
        : kind === 'stale_evidence')
    ) {
      const { pendingMessage: pending, messages } = find(id);
      const opening = pending?.initialResponse;
      // A separately reviewed opening is not proof of a bookmark. After that
      // exact save fails, keep only the authoritative failure, not its opening.
      // Other failures still retain independently reviewed, non-receipt text.
      if (
        kind !== 'answer_memory_not_saved' &&
        kind !== 'protected_memory_not_saved' &&
        kind !== 'generated_report_unavailable' &&
        pending &&
        !pending.withholdHealthBody &&
        opening &&
        opening.source !== 'receipt'
      )
        update(id, {
          pendingMessage: null,
          messages: [
            ...messages,
            {
              id: pending.id,
              role: 'assistant',
              content: '',
              initialResponse: opening,
              // Only pair the opening already visible with its saved display row;
              // a rejected body does not own durable tools, recovery, or history.
              rejectedOpeningTurnId,
              // Exclude this opening from future answer context without an
              // interruption label, body, or resumption metadata.
              incomplete: true,
            },
          ],
        });
    } else retain(id, partialCopy ?? failureCopy);
    restoreFailedPrompt(
      find,
      update,
      id,
      request.question,
      request.userMessageId,
      failureCopy,
      false,
      request.restorePromptToComposer,
    );
  };
}

/** A stopped stream remains visible as an incomplete draft, never validated history. */
export function retainPartial(
  find: (id: number) => ConversationSession,
  update: (id: number, change: Partial<ConversationSession>) => void,
  nextId: () => number,
  id: number,
  activity: string,
  retainEmpty = false,
) {
  const session = find(id);
  const content = session.pendingMessage?.content ?? '';
  update(id, {
    pendingMessage: null,
    messages:
      content ||
      session.pendingMessage?.initialResponse ||
      retainEmpty ||
      session.pendingMessage?.previousOutputs?.length ||
      session.pendingMessage?.toolEvents?.length
        ? [
            ...session.messages,
            {
              id: session.pendingMessage?.id ?? nextId(),
              role: 'assistant',
              content,
              initialResponse: session.pendingMessage?.withholdHealthBody
                ? undefined
                : session.pendingMessage?.initialResponse,
              previousOutputs: session.pendingMessage?.withholdHealthBody
                ? undefined
                : session.pendingMessage?.previousOutputs,
              activity,
              incomplete: true,
              toolMessageId: session.pendingMessage?.toolMessageId,
              toolEvents: session.pendingMessage?.toolEvents,
            },
          ]
        : session.messages,
  });
}

/** Keep a failed prompt visible and restore it to the composer only when it came from there. */
export function restoreFailedPrompt(
  find: (id: number) => ConversationSession,
  update: (id: number, change: Partial<ConversationSession>) => void,
  id: number,
  question: string,
  userMessageId: number,
  error?: string,
  idle = false,
  restorePromptToComposer = true,
  retryOrigin?: 'composer' | 'shortcut',
) {
  const session = find(id);
  const hasDifferentDraft = retryOrigin
    ? session.draft.length > 0
    : session.draft.trim().length > 0 && session.draft.trim() !== question;
  const lookupRetry = retryOrigin
    ? {
        origin: retryOrigin,
        restoredDraftRevision:
          restorePromptToComposer && !hasDifferentDraft
            ? (session.draftEditRevision ?? 0)
            : undefined,
      }
    : undefined;
  update(id, {
    pendingMessage: null,
    ...(restorePromptToComposer
      ? { draft: hasDifferentDraft ? session.draft : question }
      : {}),
    messages: session.messages.map(message =>
      message.id === userMessageId
        ? {
            ...message,
            failed: true,
            deliveryPending: false,
            ...(lookupRetry && { lookupRetry }),
          }
        : message,
    ),
    ...(error === undefined ? {} : { error }),
    ...(retryOrigin ? { errorSurface: 'lookupRetry' } : {}),
    ...(idle ? { busy: false } : {}),
  });
}
