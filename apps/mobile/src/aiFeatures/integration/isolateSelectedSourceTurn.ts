import {
  consent as scopedConsent,
  scope,
} from './conversationBackgroundProvider';
import { ragConversationFailure } from './ragConversationFailure';
import type { RagConversationServiceDependencies } from './ragConversationServiceDependencies';
import type { RagConversationObserver } from '../../ragConversation/conversationObserver';
import type {
  SelectedRecordingPorts,
  SelectedRecordingRunner,
} from './selectedRecordingConversation';

export type SelectedAttachment = NonNullable<
  RagConversationObserver[
    | 'selectedRecordingTranscript'
    | 'selectedMaterial'
    | 'selectedLocalFile'
    | 'selectedHealthRecords']
>;

/** One turn carries one explicit attachment, and only from a composer Send. */
function selectedAttachment(
  observer: RagConversationObserver | undefined,
  ordinaryComposer: boolean,
): SelectedAttachment | 'refused' | undefined {
  const picked = [
    observer?.selectedMaterial,
    observer?.selectedLocalFile,
    observer?.selectedHealthRecords,
  ].filter(value => value !== undefined);
  const recording = observer?.selectedRecordingTranscript;
  if (!picked.length) return recording;
  return picked.length > 1 || recording || !ordinaryComposer
    ? 'refused'
    : picked[0];
}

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
    const attachment = selectedAttachment(
      observer,
      observer?.inputOrigin === 'composer' &&
        !entry?.dailyReport &&
        (!entry || entry.intent === 'conversation'),
    );
    if (attachment === 'refused')
      return { status: 'failure', kind: 'validation_failed' };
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
