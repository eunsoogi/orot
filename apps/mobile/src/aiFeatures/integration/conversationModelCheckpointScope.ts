import type { ExecutionConsentPort } from '@orot/agent-runtime';
import type { RagConversationObserver } from '../../ragConversation/conversationObserver';
import { isSettingsOnlyExecutionConsent } from '../../agent/execution/useInferenceConsent';
import { isDecisionFreePreviewPreparation } from '../../ragConversation/conversationRequestPreview';
import type { ConversationEntryContext } from './conversationIntent';

export interface ModelCheckpointScope {
  readonly signal: AbortSignal;
  readonly settingsConsent?: ExecutionConsentPort;
  /** A typed report shows its own progress instead of an opening. */
  readonly showsOpening?: boolean;
}

/** Only the actual live service attaches this stock candidate port. Its permission comes from
 * Settings and never asks, so a typed report also goes on after the app is left. */
export function modelCheckpointScope(
  signal: AbortSignal,
  consent: ExecutionConsentPort,
  context?: ConversationEntryContext,
  photo?: unknown,
): ModelCheckpointScope {
  const ordinary =
    !context ||
    (context.intent === 'conversation' &&
      !context.appointmentId &&
      !context.dailyReport &&
      !context.reportRequest &&
      !context.typedPossibilityReport);
  return {
    signal,
    settingsConsent: photo ? undefined : consent,
    showsOpening: ordinary && !photo,
  };
}

export function isKnownModelCheckpointScope(
  consent: ExecutionConsentPort | undefined,
  observer: RagConversationObserver | undefined,
  retained: boolean,
) {
  return Boolean(
    consent &&
    isSettingsOnlyExecutionConsent(consent) &&
    !observer?.photoInput &&
    isDecisionFreePreviewPreparation(observer, retained),
  );
}
