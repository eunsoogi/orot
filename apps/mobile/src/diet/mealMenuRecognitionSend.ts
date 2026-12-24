import { runImageAnalysisWorkflow } from '@orot/agent-runtime';
import type { ConversationPhotoReply } from '../aiFeatures/integration/conversationModelPhotoInput';
import type { MealMenuAnalysisAccess } from './mealMenuAnalysisAccess';
import type { MealMenuRecognitionInput } from './mealMenuRecognition';
import { recognitionTarget } from './mealMenuRecognitionGate';
import { MEAL_MENU_RECOGNITION_PROMPT } from './mealMenuRecognitionResponse';

/** Resolves when the work ends or, with `aborted`, as soon as the signal aborts. */
export function untilAborted<T>(
  work: () => Promise<T>,
  signal: AbortSignal,
  aborted: T,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => resolve(aborted);
    if (signal.aborted) return abort();
    signal.addEventListener('abort', abort, { once: true });
    work()
      .then(resolve, reject)
      .finally(() => signal.removeEventListener('abort', abort));
  });
}

/** One photo send that a skip ends even when the provider never settles. */
export const sendUntilAborted = (
  send: () => Promise<ConversationPhotoReply>,
  signal: AbortSignal,
) =>
  untilAborted<ConversationPhotoReply>(
    () => send().catch(() => ({ status: 'failed', reason: 'unavailable' })),
    signal,
    { status: 'cancelled' },
  );

/**
 * One meal's analysis as LangGraph steps: prepare clean photos, admit (cancellation,
 * selection, app access and consent rechecked after the photos are ready), then analyze through
 * the selected model adapter. Only the fixed prompt and the clean photos are sent.
 */
export function analyzeMealPhotos(
  input: Pick<
    MealMenuRecognitionInput,
    'photoInput' | 'consent' | 'isCurrent' | 'allowed'
  >,
  run: {
    readonly live: () => boolean;
    readonly consentValid: () => boolean;
    readonly access?: Pick<MealMenuAnalysisAccess, 'open'>;
  },
  signal: AbortSignal,
  prepare: () => Promise<readonly string[] | null>,
  /** Called as the photos go out; the returned callback runs the moment the request ends. */
  onSend?: () => () => void,
): Promise<ConversationPhotoReply | 'not_consented'> {
  return runImageAnalysisWorkflow<ConversationPhotoReply | 'not_consented'>({
    prepare,
    unprepared: { status: 'failed', reason: 'unavailable' },
    async admit() {
      const live = () =>
        !signal.aborted && run.live() && run.access?.open() !== false;
      if (!live()) return { status: 'cancelled' };
      if (
        !run.consentValid() ||
        !(await input.consent.has(recognitionTarget(input.photoInput))) ||
        (await input.allowed?.().catch(() => false)) === false ||
        !run.consentValid()
      )
        return 'not_consented';
      return live() ? null : { status: 'cancelled' };
    },
    async analyze(photos) {
      let ended: (() => void) | undefined;
      const reply = await sendUntilAborted(() => {
        ended = onSend?.();
        return input.photoInput.send({
          jpegBase64s: photos,
          prompt: MEAL_MENU_RECOGNITION_PROMPT,
          signal,
          // The provider samples this again immediately before the native bridge and
          // after the answer. An app switch is left out, or it would drop that answer.
          isCurrent: () => input.isCurrent() && run.consentValid(),
        });
      }, signal);
      ended?.();
      return reply;
    },
  });
}
