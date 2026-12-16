import { runImageAnalysisWorkflow } from '@orot/agent-runtime';
import type { ConversationPhotoReply } from '../aiFeatures/integration/conversationModelPhotoInput';
import type { MealMenuRecognitionInput } from './mealMenuRecognition';
import { recognitionTarget } from './mealMenuRecognitionGate';
import { MEAL_MENU_RECOGNITION_PROMPT } from './mealMenuRecognitionResponse';

/** Resolves when the photo send ends or the attempt is aborted, whichever comes first. */
export function sendUntilAborted(
  send: () => Promise<ConversationPhotoReply>,
  signal: AbortSignal,
): Promise<ConversationPhotoReply> {
  return new Promise(resolve => {
    const abort = () => resolve({ status: 'cancelled' });
    if (signal.aborted) return abort();
    signal.addEventListener('abort', abort, { once: true });
    send()
      .catch((): ConversationPhotoReply => ({
        status: 'failed',
        reason: 'unavailable',
      }))
      .then(resolve, abort)
      .finally(() => signal.removeEventListener('abort', abort));
  });
}

/**
 * One meal's analysis as LangGraph steps: prepare clean photos, admit (cancellation,
 * selection and consent rechecked after the photos are ready), then analyze through
 * the selected model adapter. Only the fixed prompt and the clean photos are sent.
 */
export function analyzeMealPhotos(
  input: Pick<MealMenuRecognitionInput, 'photoInput' | 'consent' | 'isCurrent'>,
  run: { readonly live: () => boolean; readonly consentValid: () => boolean },
  signal: AbortSignal,
  prepare: () => Promise<readonly string[] | null>,
): Promise<ConversationPhotoReply | 'not_consented'> {
  return runImageAnalysisWorkflow<ConversationPhotoReply | 'not_consented'>({
    prepare,
    unprepared: { status: 'failed', reason: 'unavailable' },
    async admit() {
      if (signal.aborted || !run.live()) return { status: 'cancelled' };
      if (
        !run.consentValid() ||
        !(await input.consent.has(recognitionTarget(input.photoInput))) ||
        !run.consentValid()
      )
        return 'not_consented';
      return run.live() ? null : { status: 'cancelled' };
    },
    analyze: photos =>
      sendUntilAborted(
        () =>
          input.photoInput.send({
            jpegBase64s: photos,
            prompt: MEAL_MENU_RECOGNITION_PROMPT,
            signal,
            // The provider samples this again immediately before the native bridge.
            isCurrent: () => input.isCurrent() && run.consentValid(),
          }),
        signal,
      ),
  });
}
