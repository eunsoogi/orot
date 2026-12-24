import type { ConversationPhotoReply } from '../aiFeatures/integration/conversationModelPhotoInput';
import type { MealMenuAnalysisAccess } from './mealMenuAnalysisAccess';
import type { MealMenuRecognitionInput } from './mealMenuRecognition';
import { boundRecognitionPhotos } from './mealMenuRecognitionPhotos';
import { analyzeMealPhotos } from './mealMenuRecognitionSend';

export type MealMenuRunGuards = {
  readonly now: () => string;
  /** Applies to one request, never to the whole meal. */
  readonly timeoutMs: number;
  readonly live: () => boolean;
  readonly consentValid: () => boolean;
  readonly access: MealMenuAnalysisAccess;
  readonly resendCutOff: boolean;
};

/** One bounded request: prepare its clean photos, check consent again, then send. */
export async function requestNames(
  input: MealMenuRecognitionInput,
  run: MealMenuRunGuards,
  photoIds: readonly string[],
  onPrepared: (count: number) => void,
) {
  const attempt = new AbortController();
  const follow = () => attempt.abort();
  input.signal.addEventListener('abort', follow, { once: true });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    attempt.abort();
  }, run.timeoutMs);
  let count = 0;
  let sent = false;
  let cut = false;
  let reply: ConversationPhotoReply | 'not_consented';
  try {
    reply = await analyzeMealPhotos(
      input,
      run,
      attempt.signal,
      async () => {
        const jpegs = boundRecognitionPhotos(
          await input.photos.cleanPhotos(photoIds).catch(() => []),
        );
        if (jpegs && !attempt.signal.aborted) {
          count = jpegs.length;
          onPrepared(count);
        }
        return jpegs;
      },
      () => {
        sent = true;
        // Judged when the request ends: a pause after that did not cut it off.
        const before = run.access.pauses();
        return () => {
          cut = run.access.pauses() !== before;
        };
      },
    );
  } finally {
    clearTimeout(timer);
    input.signal.removeEventListener('abort', follow);
  }
  return { reply, count, timedOut, sent, cut };
}

/** An error that the service replied with is an answer too; a pause did not cause it. */
export const isAnswer = (reply: ConversationPhotoReply | 'not_consented') =>
  reply !== 'not_consented' &&
  (reply.status === 'text' ||
    (reply.status === 'failed' &&
      (reply.answered ||
        reply.reason === 'quota' ||
        reply.reason === 'refused')));
