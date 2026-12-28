import { observeConversationFinalization as finalize } from './conversationFinalizationDiagnostics';
import type { createConversationTurnRetention } from './conversationTurnRetention';
import type { ConversationSession } from './conversationSessionTypes';
import type { PendingTurn } from './conversationSessionTypes';
import type { RagConversationObserver } from './service';
import { t } from '../i18n';
import { isPossibilityReport } from './conversationReportPresentation';
import type { ExactOwnedSaveRetry } from './conversationRetrySave';

type Turn = ReturnType<typeof createConversationTurnRetention>;

/** Keep failed writes until explicitly retried or their owning conversation is removed. */
export function createConversationRequestSaveRecovery(
  update: (id: number, change: Partial<ConversationSession>) => void,
  find: (id: number) => ConversationSession | undefined,
) {
  const pending = new Map<number, Turn[]>();
  const exactPossibilities = new WeakSet<Turn>();
  const retrying = new Map<number, AbortController>();
  const observed = new Map<number, Set<Turn>>();
  const suspended = new Set<number>();
  const failed = (id: number, turn: Turn, request?: PendingTurn) => {
    const turns = pending.get(id) ?? [];
    if (turn.canRetry() && !turns.includes(turn)) turns.push(turn);
    if (turns.length) pending.set(id, turns);
    update(id, {
      unsavedCount: turns.length,
      unsavedOverviewPossibilityTurnId:
        turns.length === 1 &&
        turns[0] &&
        exactPossibilities.has(turns[0]) &&
        turns[0].canRetry()
          ? turns[0].toolMessageId
          : undefined,
      error: turns.length
        ? t('ragConversation.conversation.answerSaveFailed')
        : t('ragConversation.conversation.answerSaveSourceUnavailable'),
      errorKind: 'save',
      errorIntent: request?.requestIntent,
      errorRequestId: request?.userMessageId,
    });
  };
  return {
    /** An answer that is not stored yet, but that a retry can still store. */
    awaitsSave: (id: number, turnId: string) =>
      Boolean(pending.get(id)?.some(turn => turn.toolMessageId === turnId)),
    discardOpenings(id: number) {
      // Includes deferred/failed saves after the visible request has already settled.
      for (const turn of observed.get(id) ?? []) turn.discardOpening();
    },
    observer(
      id: number,
      turn: Turn,
      request: PendingTurn,
      current: () => boolean,
    ): Pick<
      RagConversationObserver,
      'onRetentionCandidate' | 'onRetentionFailure'
    > {
      const turns = observed.get(id) ?? new Set<Turn>();
      turns.add(turn);
      observed.set(id, turns);
      return {
        async onRetentionCandidate(candidate, signal) {
          request.answered = true;
          if (isPossibilityReport(candidate)) exactPossibilities.add(turn);
          request.saving = true;
          try {
            await finalize('conversation_save', () =>
              turn.save(candidate, signal),
            );
            exactPossibilities.delete(turn);
            request.committed = true;
          } finally {
            request.saving = false;
          }
        },
        onRetentionFailure(prepare) {
          request.answered = true;
          if (prepare && current()) turn.defer(prepare);
          if (current()) failed(id, turn, request);
        },
      };
    },
    async retry(id: number, expected?: ExactOwnedSaveRetry) {
      const turns = pending.get(id);
      if (!turns?.length || retrying.has(id) || suspended.has(id)) return;
      if (
        expected &&
        (expected.signal.aborted ||
          !expected.current() ||
          turns.length !== 1 ||
          turns[0]?.toolMessageId !== expected.turnId ||
          !exactPossibilities.has(turns[0]) ||
          !turns[0].canRetry())
      )
        return;
      while (turns.length && !turns[0]!.hasPending()) turns.shift();
      if (!turns.length) {
        pending.delete(id);
        update(id, { unsavedCount: 0 });
        return;
      }
      const turn = turns[0]!;
      const controller = new AbortController();
      const stop = () => controller.abort();
      expected?.signal.addEventListener('abort', stop, { once: true });
      if (expected?.signal.aborted) stop();
      retrying.set(id, controller);
      update(id, { retryingSave: true });
      try {
        if (controller.signal.aborted) return;
        const stamp = await turn.retry(controller.signal);
        if (pending.get(id) !== turns) return;
        const index = turns.indexOf(turn);
        if (index >= 0) turns.splice(index, 1);
        if (!turns.length) pending.delete(id);
        const session = find(id);
        update(id, {
          // Bind the committed retry to the existing bubble without changing its content.
          ...(session &&
          !session.quarantined &&
          (!expected || (!expected.signal.aborted && expected.current()))
            ? {
                messages: session.messages.map(message =>
                  message.role === 'assistant' &&
                  message.toolMessageId === turn.toolMessageId
                    ? {
                        ...message,
                        retainedTurnId: turn.toolMessageId,
                        ...stamp,
                      }
                    : message,
                ),
              }
            : {}),
          unsavedCount: turns.length,
          error: turns.length
            ? t('ragConversation.conversation.unsavedAnswersRemain')
            : // A saved reply is prose from here on, so say why it is no report.
              stamp?.possibilityConversationOnly
              ? t('ragConversation.failurePossibilityConversationOnly')
              : '',
        });
      } catch {
        if (pending.get(id) === turns && !suspended.has(id)) {
          if (!turn.hasPending()) {
            const index = turns.indexOf(turn);
            if (index >= 0) turns.splice(index, 1);
            if (!turns.length) pending.delete(id);
          }
          update(id, {
            unsavedCount: turns.length,
            error: turn.hasPending()
              ? t('ragConversation.conversation.answerSaveRetry')
              : t('ragConversation.conversation.answerSaveSourceChanged'),
          });
        }
      } finally {
        expected?.signal.removeEventListener('abort', stop);
        if (retrying.get(id) === controller) {
          retrying.delete(id);
          update(id, { retryingSave: false });
        }
      }
    },
    suspend(id: number, exclude?: Turn) {
      suspended.add(id);
      const turns = pending.get(id) ?? [];
      for (const turn of observed.get(id) ?? []) {
        if (turn !== exclude && turn.hasPending() && !turns.includes(turn))
          turns.push(turn);
      }
      if (turns.length) pending.set(id, turns);
      retrying.get(id)?.abort();
    },
    resume(id: number) {
      suspended.delete(id);
      const turns = pending.get(id) ?? [];
      const remaining = turns.filter(turn => turn.hasPending());
      turns.splice(0, turns.length, ...remaining);
      if (turns.length) pending.set(id, turns);
      else pending.delete(id);
      const count = turns.length;
      if (count)
        update(id, {
          unsavedCount: count,
          error: t('ragConversation.conversation.unsavedAnswersRemain'),
        });
    },
    forget(id: number) {
      retrying.get(id)?.abort();
      retrying.delete(id);
      update(id, { retryingSave: false });
      for (const turn of pending.get(id) ?? []) turn.discardRetry();
      pending.delete(id);
      observed.delete(id);
      suspended.delete(id);
    },
    dispose() {
      for (const controller of retrying.values()) controller.abort();
      retrying.clear();
      for (const turns of pending.values())
        for (const turn of turns) turn.discardRetry();
      pending.clear();
      observed.clear();
      suspended.clear();
    },
  };
}
