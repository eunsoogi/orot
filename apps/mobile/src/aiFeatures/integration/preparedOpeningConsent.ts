import type { Feature } from '../../providers/diagnosticTypes';
import { reportOpening } from './openingObservation';
import { startRagConversationOpening } from './contextualConversationOpening';
import type { ExecutionConsentPort } from '@orot/agent-runtime';
import type { LanguageModelProvider } from '@orot/model-runtime';
import {
  observePreparedMainHandoff,
  onceAncillaryRetirement,
} from './observePreparedMainHandoff';
import type { RagConversationObserver } from '../../ragConversation/conversationObserver';
import type { ConversationEntryContext } from './conversationIntent';

/** The optional opening owns no user prompt until local preflight succeeds.
 * Failure closes only this gate; it never approves, reuses or dismisses another request. */
export function createPreparedOpeningConsent(
  consent: ExecutionConsentPort,
  feature?: Feature,
) {
  let settle!: (ready: boolean) => void;
  let settled = false;
  reportOpening('opening_preflight', 'started', feature);
  const ready = new Promise<boolean>(resolve => {
    settle = resolve;
  });
  const port: ExecutionConsentPort = {
    ...(consent.subscribeAuthorizationInvalidation
      ? {
          subscribeAuthorizationInvalidation:
            consent.subscribeAuthorizationInvalidation.bind(consent),
        }
      : {}),
    ...(consent.isAuthorizationCurrent
      ? { isAuthorizationCurrent: consent.isAuthorizationCurrent.bind(consent) }
      : {}),
    async authorize(request) {
      if (!(await ready) || request.signal.aborted) return 'renewal_required';
      return consent.authorize(request);
    },
  };
  return {
    port,
    release(value: boolean) {
      if (settled) return;
      settled = true;
      reportOpening(
        'opening_preflight',
        value ? 'completed' : 'failed',
        feature,
      );
      settle(value);
    },
  };
}

/** Start an opening with its own local-preparation gate; cleanup always releases waiters. */
type RagOpeningArgs = Parameters<typeof startRagConversationOpening>;
export function startPreparedRagOpening(
  selected: RagOpeningArgs[0],
  request: string,
  observer: RagOpeningArgs[2],
  consent: ExecutionConsentPort,
  signal: AbortSignal,
  context: {
    readonly current?: RagOpeningArgs[5];
    readonly entryContext?: ConversationEntryContext;
  },
) {
  const gate = createPreparedOpeningConsent(consent);
  const { entryContext } = context;
  const intent = entryContext?.intent;
  const ordinaryEntry =
    !entryContext ||
    (entryContext.intent === 'conversation' &&
      entryContext.appointmentId === undefined &&
      entryContext.dailyReport === undefined &&
      entryContext.reportRequest === undefined &&
      entryContext.typedPossibilityReport === undefined &&
      entryContext.directDailyReportRequest === undefined);
  const allowA2UI =
    (!intent || intent === 'conversation') &&
    !context.current &&
    !observer?.selectedRecordingTranscript &&
    !observer?.expectedVoiceSelection &&
    !observer?.photoInput;
  const possibilityReport =
    entryContext?.intent === 'possibilities' &&
    !observer?.photoInput &&
    ((observer?.inputOrigin === 'shortcut' &&
      entryContext.entryKey !== 'restored') ||
      (observer?.inputOrigin === 'composer' &&
        entryContext.typedPossibilityReport === true));
  const concurrentReview =
    !possibilityReport && Boolean(observer?.preparedTemplateOpening);
  let reviewDispatched = false;
  const markReviewDispatch = () => {
    reviewDispatched = true;
  };
  const opening = startRagConversationOpening(
    selected,
    request,
    observer,
    gate.port,
    signal,
    context.current,
    allowA2UI,
    ordinaryEntry,
    possibilityReport ? true : undefined,
    markReviewDispatch,
  );
  const retire = onceAncillaryRetirement(opening.dispose);
  return {
    done: opening.done,
    // The combined proposal already owns the initial model dispatch. Its
    // optional review must not hold the final response behind consent or I/O.
    ...(concurrentReview && {
      concurrentReview: true as const,
      bindFinal<T extends { provider: LanguageModelProvider }>(
        execution: T,
      ): T {
        return {
          ...execution,
          provider: observePreparedMainHandoff(execution.provider, () => {
            if (!reviewDispatched) retire();
          }),
        };
      },
      observeFinal(current: RagConversationObserver | undefined) {
        if (!current?.onTaskStreamEvent) return current;
        return {
          ...current,
          onTaskStreamEvent(
            event: Parameters<
              NonNullable<RagConversationObserver['onTaskStreamEvent']>
            >[0],
          ) {
            // Close synchronously before any answer text can become visible.
            if (
              (event.type === 'text_delta' || event.type === 'text_snapshot') &&
              event.text.length > 0
            )
              retire();
            current.onTaskStreamEvent?.(event);
          },
        };
      },
    }),
    finalize(disposeAnswerMemory: () => void) {
      return () => {
        try {
          if (concurrentReview) retire();
        } finally {
          disposeAnswerMemory();
        }
      };
    },
    ready: () => gate.release(true),
    dispose() {
      gate.release(false);
      opening.dispose();
    },
  };
}
