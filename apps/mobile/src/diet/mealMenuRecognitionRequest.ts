import type { ConversationPhotoReply } from '../aiFeatures/integration/conversationModelPhotoInput';
import type { MealMenuAnalysisAccess } from './mealMenuAnalysisAccess';
import type { MealMenuRecognitionInput } from './mealMenuRecognition';
import { boundRecognitionPhotos } from './mealMenuRecognitionPhotos';
import { analyzeMealPhotos, untilAborted } from './mealMenuRecognitionSend';

export type MealMenuRunGuards = {
  readonly now: () => string;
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
  const { signal } = input;
  let count = 0;
  let sent = false;
  let cut = false;
  const reply = await analyzeMealPhotos(
    input,
    run,
    signal,
    async () => {
      // The native read cannot be cancelled. A skip leaves it behind, so a read that
      // never returns cannot keep the meal claimed, and late photos are dropped.
      const jpegs = boundRecognitionPhotos(
        await untilAborted(
          () => input.photos.cleanPhotos(photoIds).catch(() => []),
          signal,
          [],
        ),
      );
      if (jpegs && !signal.aborted) {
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
  return { reply, count, sent, cut };
}

/** An error that the service replied with is an answer too; a pause did not cause it. */
export const isAnswer = (reply: ConversationPhotoReply | 'not_consented') =>
  reply !== 'not_consented' &&
  (reply.status === 'text' ||
    (reply.status === 'failed' &&
      (reply.answered ||
        reply.reason === 'quota' ||
        reply.reason === 'refused')));
