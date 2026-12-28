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

/** How long the answer request waits for the review of a combined opening. On a Mac
 * host a review took 0.3 to 0.9 s in its own session and up to 3.4 s in a kept one.
 * A longer one is late: it is cancelled here, before the answer request starts, so
 * its verdict can never show the opening and it does not compete for the model. */
export const PREPARED_REVIEW_GRACE_MS = 4_000;

async function settledOrLate(
  done: Promise<void>,
  signal: AbortSignal,
  retireLate: () => void,
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stop = () => {};
  const late = new Promise<void>(resolve => {
    stop = resolve;
    timer = setTimeout(() => {
      reportOpening('opening_delivery', 'timeout');
      retireLate();
      resolve();
    }, PREPARED_REVIEW_GRACE_MS);
    signal.addEventListener('abort', stop, { once: true });
    if (signal.aborted) resolve();
  });
  try {
    await Promise.race([done, late]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
  }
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
  const preparedReview =
    !possibilityReport && Boolean(observer?.preparedTemplateOpening);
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
  );
  const retire = onceAncillaryRetirement(opening.dispose);
  return {
    done: opening.done,
    // The combined proposal already owns the initial model dispatch. Its
    // optional review holds the answer request only for a short bounded time,
    // and is over, shown or cancelled, when that request starts.
    ...(preparedReview && {
      settledOrLate: () => settledOrLate(opening.done, signal, retire),
      bindFinal<T extends { provider: LanguageModelProvider }>(
        execution: T,
      ): T {
        return {
          ...execution,
          provider: observePreparedMainHandoff(execution.provider, retire),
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
          if (preparedReview) retire();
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
