import type { ConversationPhotoReply } from '../aiFeatures/integration/conversationModelPhotoInput';
import type {
  MealMenuFoundOutcome,
  MealMenuRecognitionInput,
  MealMenuRecognitionOutcome,
} from './mealMenuRecognition';
import {
  boundRecognitionPhotos,
  MEAL_MENU_RECOGNITION_PHOTO_LIMIT,
  planMealMenuRecognitionPhotos,
} from './mealMenuRecognitionPhotos';
import { completeMealMenuReply } from './mealMenuRecognitionResult';
import { analyzeMealPhotos } from './mealMenuRecognitionSend';

/** Failures of the account or connection, which every later request would hit too. */
const STOPPING = new Set(['auth', 'quota', 'offline']);
export const isStopping = (
  reason: string,
): reason is 'auth' | 'quota' | 'offline' => STOPPING.has(reason);

export type MealMenuRunGuards = {
  readonly now: () => string;
  /** Applies to one request, never to the whole meal. */
  readonly timeoutMs: number;
  readonly live: () => boolean;
  readonly consentValid: () => boolean;
};

export type MealStep = {
  /** With `end`, this is what an unfinished meal had already found. */
  readonly outcome?: MealMenuRecognitionOutcome;
  /** `gone`: deleted meanwhile; it counts as ended and nothing is sent for it. */
  readonly end?: 'gone' | 'skipped' | 'not_consented';
};

/** One bounded request: prepare its clean photos, check consent again, then send. */
async function requestNames(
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
  let reply: ConversationPhotoReply | 'not_consented';
  try {
    reply = await analyzeMealPhotos(input, run, attempt.signal, async () => {
      const jpegs = boundRecognitionPhotos(
        await input.photos.cleanPhotos(photoIds).catch(() => []),
      );
      if (jpegs && !attempt.signal.aborted) {
        count = jpegs.length;
        onPrepared(count);
      }
      return jpegs;
    });
  } finally {
    clearTimeout(timer);
    input.signal.removeEventListener('abort', follow);
  }
  return { reply, count, timedOut };
}

/**
 * Looks at every photo of one meal in consecutive bounded requests, in display order.
 * Names are saved after each answer, so a later skip, failure or closed screen cannot
 * lose them. A request that fails or times out ends the meal; an answer without usable
 * names does not, because a later photo can still show the menu.
 */
export async function recognizeMeal(
  input: MealMenuRecognitionInput,
  mealId: string,
  run: MealMenuRunGuards,
): Promise<MealStep> {
  const { now } = run;
  const { store } = input;
  const stored = await store.readMeal(mealId);
  if (!run.live()) return { end: 'skipped' };
  const startedAt = now();
  if (!stored || !(await store.begin(mealId, startedAt)))
    return { end: 'gone' };
  // Cancellation can happen while SQLite saves the running state.
  if (!run.live()) {
    await store.clear(mealId);
    return { end: 'skipped' };
  }
  const plan = planMealMenuRecognitionPhotos(stored.photos);
  let { photoCount } = plan;
  let waiting = plan.photoIds;
  let sentCount = 0;
  let usedCount = 0;
  let added = 0;
  let overflow = 0;
  let named = false;
  let unreadable = false;
  const counts = () => ({ photoCount, sentCount, usedCount });
  const found = (): MealMenuFoundOutcome => ({
    mealId,
    status: 'found',
    added,
    overflow,
    ...counts(),
  });
  const report = (reached: number) =>
    input.onPhotos?.({
      mealId,
      photoCount,
      reached,
      soFar: usedCount ? found() : null,
    });
  const interrupted = async (
    end: 'skipped' | 'not_consented',
  ): Promise<MealStep> => {
    await store.clear(mealId);
    return usedCount ? { end, outcome: found() } : { end };
  };
  const current = () => run.live() && run.consentValid();
  let failure:
    Extract<MealMenuRecognitionOutcome, { status: 'failed' }>['reason'] | null =
    null;

  do {
    if (sentCount) {
      // The person can edit the meal between two requests. A photo they removed is never
      // sent, and a deleted meal or a newer lookup ends this one without a write.
      const latest = await store.readMeal(mealId);
      const state = latest?.menuRecognition;
      if (state?.status !== 'running' || state.startedAt !== startedAt)
        return usedCount
          ? { end: 'skipped', outcome: found() }
          : { end: 'skipped' };
      const kept = new Set(latest?.photos.map(photo => photo.id));
      waiting = waiting.filter(id => kept.has(id));
      photoCount = sentCount + waiting.length;
      if (!waiting.length) break;
    }
    const group = waiting.slice(0, MEAL_MENU_RECOGNITION_PHOTO_LIMIT);
    const { reply, count, timedOut } = await requestNames(
      input,
      run,
      group,
      prepared => report(sentCount + prepared),
    );
    if (reply === 'not_consented' || !run.consentValid())
      return interrupted('not_consented');
    if (!run.live() || (reply.status === 'cancelled' && !timedOut))
      return interrupted('skipped');
    // The size bound can admit fewer photos than asked; the rest go in the next request.
    const ids = group.slice(0, count);
    sentCount += ids.length;
    waiting = waiting.slice(ids.length);
    if (timedOut) failure = 'timeout';
    else if (reply.status === 'text') {
      const parsed = await completeMealMenuReply(
        input,
        stored,
        reply.text,
        current,
        now,
        { ids, startedAt, last: !waiting.length },
      );
      if (parsed.fill === 'source_retired')
        return usedCount
          ? { end: 'skipped', outcome: found() }
          : { end: 'skipped' };
      if (!parsed.fill && !current())
        return interrupted(run.consentValid() ? 'skipped' : 'not_consented');
      if (parsed.fill) {
        named = true;
        added += parsed.fill.added.length;
        overflow += parsed.fill.overflow;
      }
      if (!parsed.fill && parsed.status === 'invalid_response')
        unreadable = true;
      else {
        usedCount += ids.length;
        report(sentCount);
      }
    } else {
      const reason = reply.status === 'failed' ? reply.reason : 'unavailable';
      // A declined photo set is an answer without names, not a broken connection.
      if (reason !== 'refused') failure = reason;
    }
  } while (!failure && waiting.length);

  if (named && (!failure || !isStopping(failure))) {
    // Closes the running state when the last answer did not close it with its names.
    await store.complete(mealId, [], now(), {
      current: () => true,
      source: { startedAt, photos: [] },
    });
    return { outcome: found() };
  }
  if (!failure) {
    if (!unreadable) {
      await store.fail(mealId, 'not_found', now());
      return { outcome: { mealId, status: 'not_found', ...counts() } };
    }
    failure = 'invalid_response';
  }
  if (failure === 'unavailable') await store.clear(mealId);
  else await store.fail(mealId, failure, now());
  if (named && isStopping(failure))
    return { outcome: { ...found(), stopReason: failure } };
  return {
    outcome: { mealId, status: 'failed', reason: failure, ...counts() },
  };
}
