import { throughPauses } from './mealMenuAnalysisAccess';
import type {
  MealMenuFoundOutcome,
  MealMenuRecognitionInput,
  MealMenuRecognitionOutcome,
} from './mealMenuRecognition';
import {
  MEAL_MENU_RECOGNITION_PHOTO_LIMIT,
  planMealMenuRecognitionPhotos,
} from './mealMenuRecognitionPhotos';
import { completeMealMenuReply } from './mealMenuRecognitionResult';
import {
  isAnswer,
  requestNames,
  type MealMenuRunGuards,
} from './mealMenuRecognitionRequest';

/** Failures of the account or connection, which every later request would hit too. */
const STOPPING = new Set(['auth', 'quota', 'offline']);
export const isStopping = (
  reason: string,
): reason is 'auth' | 'quota' | 'offline' => STOPPING.has(reason);

export type MealStep = {
  /** With `end`, this is what an unfinished meal had already found. */
  readonly outcome?: MealMenuRecognitionOutcome;
  /** `gone`: deleted meanwhile; it counts as ended and nothing is sent for it. */
  readonly end?: 'gone' | 'skipped' | 'not_consented';
};

/**
 * Looks at every photo of one meal in consecutive bounded requests, in display order.
 * Names are saved after each answer, so a later skip, failure or closed screen cannot
 * lose them. A request that fails or times out ends the meal; an answer without usable
 * names does not, because a later photo can still show the menu. An app switch or a lock
 * ends nothing: the meal waits and goes on with the photos that have no answer yet.
 */
export async function recognizeMeal(
  input: MealMenuRecognitionInput,
  mealId: string,
  run: MealMenuRunGuards,
): Promise<MealStep> {
  const { now } = run;
  const { store, signal } = input;
  const { access } = run;
  const local = <T>(work: () => Promise<T>, done?: (result: T) => boolean) =>
    throughPauses(access, signal, work, done);
  const stored = await local(() => store.readMeal(mealId));
  if (!run.live()) return { end: 'skipped' };
  const startedAt = now();
  if (!stored || !(await local(() => store.begin(mealId, startedAt))))
    return { end: 'gone' };
  // Cancellation can happen while SQLite saves the running state.
  if (!run.live()) {
    await local(() => store.clear(mealId));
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
  let first = true;
  let split = photoCount > MEAL_MENU_RECOGNITION_PHOTO_LIMIT;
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
      split,
      soFar: usedCount ? found() : null,
    });
  const interrupted = async (
    end: 'skipped' | 'not_consented',
  ): Promise<MealStep> => {
    await local(() => store.clear(mealId));
    return usedCount ? { end, outcome: found() } : { end };
  };
  const current = () => run.live() && run.consentValid();
  let failure:
    Extract<MealMenuRecognitionOutcome, { status: 'failed' }>['reason'] | null =
    null;

  do {
    if (!first) {
      // The person can edit the meal between two requests. A photo they removed is never
      // sent, and a deleted meal or a newer lookup ends this one without a write.
      const latest = await local(() => store.readMeal(mealId));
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
    first = false;
    await access.ready(signal);
    const before = access.pauses();
    const group = waiting.slice(0, MEAL_MENU_RECOGNITION_PHOTO_LIMIT);
    const { reply, count, timedOut, sent, cut } = await requestNames(
      input,
      run,
      group,
      prepared => {
        // Large photos can need a second request even when there are three or fewer.
        split ||= prepared < waiting.length;
        report(sentCount + prepared);
      },
    );
    // A sent request counts as cut off only when the pause came before it ended. Photos
    // that never left the device just wait for the return.
    if (
      !isAnswer(reply) &&
      (cut || !sent) &&
      (await access.ready(signal)) &&
      access.pauses() !== before
    ) {
      // Cut off by an app switch or a lock, not a failure. The next pass checks the meal,
      // the consent and the setting again before anything is sent.
      if (sent && !run.resendCutOff) {
        sentCount += count;
        waiting = waiting.slice(count);
        unreadable = true;
      }
      continue;
    }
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
      // An answer that arrived while locked is saved after the return, not asked again.
      const parsed = await local(
        () =>
          completeMealMenuReply(
            input,
            stored,
            reply.text,
            () => current() && access.open(),
            now,
            { ids, startedAt, last: !waiting.length },
          ),
        result => result.fill !== null,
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
    await local(() =>
      store.complete(mealId, [], now(), {
        current: () => true,
        source: { startedAt, photos: [] },
      }),
    );
    return { outcome: found() };
  }
  if (!failure) {
    if (!unreadable) {
      await local(() => store.fail(mealId, 'not_found', now()));
      return { outcome: { mealId, status: 'not_found', ...counts() } };
    }
    failure = 'invalid_response';
  }
  const reason = failure;
  await local(() =>
    reason === 'unavailable'
      ? store.clear(mealId)
      : store.fail(mealId, reason, now()),
  );
  if (named && isStopping(failure))
    return { outcome: { ...found(), stopReason: failure } };
  return {
    outcome: { mealId, status: 'failed', reason: failure, ...counts() },
  };
}
