import {
  consent as scopedConsent,
  scope,
} from './conversationBackgroundProvider';
import { ragConversationFailure } from './ragConversationFailure';
import type { RagConversationServiceDependencies } from './ragConversationServiceDependencies';
import type {
  SelectedRecordingPorts,
  SelectedRecordingRunner,
} from './selectedRecordingConversation';

function linkRecordingAbort(signal: AbortSignal, controller: AbortController) {
  const abort = () => controller.abort();
  signal.addEventListener('abort', abort, { once: true });
  if (signal.aborted) abort();
  return () => signal.removeEventListener('abort', abort);
}

/** Route only app-owned selections through the isolated graph; never retry them as generic sends. */
export function isolateSelectedRecordingTurnWith(
  execute: SelectedRecordingRunner,
  dependencies: SelectedRecordingPorts &
    Pick<RagConversationServiceDependencies, 'consent'>,
  ordinary: Parameters<
    typeof import('./conversationRunOptions').observeConversationReceiptTiming
  >[0],
): typeof ordinary {
  return async (question, previous, signal, observer, entry) => {
    if (
      (observer?.selectedMaterial || observer?.selectedLocalFile) &&
      (observer.selectedRecordingTranscript ||
        (observer.selectedMaterial && observer.selectedLocalFile) ||
        observer.inputOrigin !== 'composer' ||
        entry?.dailyReport ||
        (entry && entry.intent !== 'conversation'))
    )
      return { status: 'failure', kind: 'validation_failed' };
    const attachment =
      observer?.selectedMaterial ??
      observer?.selectedLocalFile ??
      observer?.selectedRecordingTranscript;
    if (!attachment || !observer)
      return ordinary(question, previous, signal, observer, entry);
    const request = question.trim();
    if (!request || request.length > 1000 || observer.photoInput)
      return { status: 'failure', kind: 'validation_failed' };
    const linked = scope(signal, observer);
    let revoke = () => {};
    try {
      revoke = linkRecordingAbort(attachment.signal, linked.controller);
      return await execute({
        ...dependencies,
        question: request,
        observer,
        attachment,
        signal: linked.controller.signal,
        consent: scopedConsent(dependencies.consent, observer),
      });
    } catch (error) {
      return ragConversationFailure(
        error,
        linked.controller.signal,
        'workflow',
      );
    } finally {
      revoke();
      linked.dispose();
    }
  };
}
