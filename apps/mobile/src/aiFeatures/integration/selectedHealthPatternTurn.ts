import type { RagConversationObserver } from '../../ragConversation/conversationObserver';
import { AppState } from 'react-native';
import {
  canSelectConversationChoice,
  overviewChoiceOptions,
} from '../../ragConversation/selectConversationChoice';
import type {
  ConversationSender,
  ConversationSessions,
} from '../../ragConversation/conversationSessions';
import type {
  createSelectedHealthPatternService,
  SelectedHealthPatternOutcome,
} from './selectedHealthPatternService';
import { createLinkedAbortController } from './linkedAbortController';
import { allowReportConversationLease } from '../../ragConversation/reportConversationSender';
import { providerFailureKind } from '../../ragConversation/outcome';
import type { Question, PatternResult } from './selectedHealthPatternTypes';

type Input = {
  service: ReturnType<typeof createSelectedHealthPatternService>;
  question: Question;
  /** The actual current composer owner, not text or authority suggested by the model. */
  authoredRequest?: Readonly<{
    text: string;
    observer: RagConversationObserver;
  }>;
  isCurrent(): boolean;
  /** Existing presentation formatter only; the model result never carries prose. */
  present(result: PatternResult): string;
  settled(result: SelectedHealthPatternOutcome): void;
};
const cancelled = { status: 'failure', kind: 'cancelled' } as const;

/** Uses the caller's stock retained turn. No second submission for a typed
 * composer action, and no model-router bypass for free-form input. */
export function selectedHealthPatternTurn(input: Input): ConversationSender {
  return async (question, _history, signal, observer) => {
    if (
      !signal ||
      !observer?.onRetentionCandidate ||
      (input.authoredRequest
        ? observer !== input.authoredRequest.observer ||
          question !== input.authoredRequest.text
        : question !== input.question.question.trim()) ||
      signal.aborted ||
      !input.isCurrent()
    )
      return cancelled;
    const current = () => !signal.aborted && input.isCurrent();
    const onRetentionCandidate = observer.onRetentionCandidate;
    let savedAnswer: string | undefined;
    const outcome = await input.service.launch(input.question, {
      signal,
      isCurrent: current,
      beforeModelRequest: observer.beforeModelRequest,
      async publish(result, authority) {
        const linked = createLinkedAbortController(authority.signal);
        const publishSignal = linked.controller.signal;
        const live = () =>
          current() && !publishSignal.aborted && authority.isCurrent();
        // The existing atomic retained-turn write now receives the terminal
        // graph grant through the same cancellation signal as its owner.
        const unsubscribe = authority.subscribe(() =>
          linked.controller.abort(),
        );
        try {
          if (!live()) return 'consent_required';
          const answer = input.present(result);
          const saved = await input.service.retain(result, {
            signal: publishSignal,
            isCurrent: live,
            answer,
            requestText: question,
            onRetentionCandidate,
          });
          if (saved !== 'saved')
            return !live()
              ? 'consent_required'
              : saved === 'changed'
                ? 'stale_evidence'
                : 'unavailable';
          savedAnswer = answer;
          return 'published';
        } finally {
          unsubscribe();
          linked.dispose();
        }
      },
    });
    if (!current()) return cancelled;
    if (
      outcome.status !== 'ready' &&
      outcome.status !== 'no-meaningful-difference'
    ) {
      input.settled(outcome);
      return outcome.status === 'non-comparable'
        ? { status: 'no_evidence' }
        : {
            status: 'failure',
            kind:
              outcome.status === 'denied'
                ? 'consent_required'
                : outcome.status === 'model-unavailable'
                  ? (providerFailureKind(outcome.providerErrorCode) ??
                    'provider_unavailable')
                  : outcome.status === 'failed'
                    ? outcome.kind
                    : 'cancelled',
          };
    }
    if (savedAnswer === undefined)
      return { status: 'failure', kind: 'validation_failed' };
    if (current()) input.settled(outcome);
    // Existing archive source pills carry canonical retained ordinal identities.
    return {
      status: 'answer',
      answer: savedAnswer,
      citations: [],
      healthPatternResult: true,
    };
  };
}

/** A genuine recommendation tap obtains the ordinary existing active session
 * and retention/cancel lifecycle. It neither reads nor clears composer drafts. */
export function sendSelectedHealthPatternChoice(
  store: ConversationSessions,
  sessionId: number,
  input: Omit<Input, 'authoredRequest'>,
  routeSignal: AbortSignal,
) {
  const initial = store.getSnapshot();
  const session = initial.sessions.find(row => row.id === sessionId);
  const isCurrent = () =>
    !routeSignal.aborted &&
    input.isCurrent() &&
    AppState.currentState === 'active' &&
    store.ownsActiveSession(sessionId);
  if (
    !session ||
    initial.activeId !== sessionId ||
    !isCurrent() ||
    !canSelectConversationChoice(store, session, overviewChoiceOptions)
  )
    return;
  const send = selectedHealthPatternTurn({ ...input, isCurrent });
  return store.sendQuickPrompt(
    sessionId,
    input.question.question,
    allowReportConversationLease(
      async (question, history, sessionSignal, observer) => {
        if (!sessionSignal || sessionSignal.aborted || !isCurrent())
          return cancelled;
        const linked = createLinkedAbortController(routeSignal);
        const abort = () => linked.controller.abort();
        sessionSignal.addEventListener('abort', abort, { once: true });
        try {
          return await send(
            question,
            history,
            linked.controller.signal,
            observer,
          );
        } finally {
          sessionSignal.removeEventListener('abort', abort);
          linked.dispose();
        }
      },
    ),
  );
}
