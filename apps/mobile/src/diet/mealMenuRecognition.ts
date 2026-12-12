import type { ConversationPhotoReply } from '../aiFeatures/integration/conversationModelPhotoInput';
import type { MealMenuRecognitionConsent } from './mealMenuRecognitionConsent';
import {
  recognitionTarget,
  type SupportedPhotoInput,
} from './mealMenuRecognitionGate';
import {
  boundRecognitionPhotos,
  planMealMenuRecognitionPhotos,
  type MealMenuRecognitionPhotoSource,
} from './mealMenuRecognitionPhotos';
import { sendUntilAborted } from './mealMenuRecognitionSend';
import {
  MEAL_MENU_RECOGNITION_PROMPT,
  parseMealMenuRecognitionReply,
} from './mealMenuRecognitionResponse';
import type {
  MealMenuRecognitionFailure,
  MealMenuRecognitionStore,
} from './mealMenuRecognitionStore';

/**
 * Per-meal time limit. The existing conversation photo path has no time limit of its
 * own, so this uses the 30 seconds assumed by SPEC 4.3.
 */
export const MEAL_MENU_RECOGNITION_TIMEOUT_MS = 30_000;

type Sent = { readonly photoCount: number; readonly sentCount: number };
export type MealMenuRecognitionOutcome =
  | (Sent & {
      readonly mealId: string;
      readonly status: 'found';
      readonly added: number;
      /** New names left out by the 12-item limit. */
      readonly overflow: number;
    })
  | (Sent & { readonly mealId: string; readonly status: 'not_found' })
  | (Sent & {
      readonly mealId: string;
      readonly status: 'failed';
      /**
       * `unavailable`: no usable photo could be prepared, or the model failed for no
       * known reason. Nothing usable came back, so no state is stored for the meal
       * (the six stored reasons describe answers); it can be tried again from detail.
       */
      readonly reason:
        Exclude<MealMenuRecognitionFailure, 'not_found'> | 'unavailable';
    });

export type MealMenuRecognitionRun = {
  /**
   * `finished`: every meal was tried. `skipped`: "건너뛰기", back, app lock or
   * background, or a model/account change stopped it. `stopped`: sign-in, usage
   * limit or no connection; the remaining meals would fail the same way.
   * `not_consented`: no receipt for this account and model. Checked before every
   * meal's send, so consent revoked during a run stops it before the next photo leaves.
   */
  readonly status: 'finished' | 'skipped' | 'stopped' | 'not_consented';
  readonly stopReason?: 'auth' | 'quota' | 'offline';
  /** Meals that ended, in order. Skipped meals are not listed. */
  readonly outcomes: readonly MealMenuRecognitionOutcome[];
};

export interface MealMenuRecognitionInput {
  /** Meals saved by this registration (or the one meal of the detail button), in order. */
  readonly mealIds: readonly string[];
  readonly photoInput: SupportedPhotoInput;
  readonly consent: MealMenuRecognitionConsent;
  readonly store: MealMenuRecognitionStore;
  readonly photos: MealMenuRecognitionPhotoSource;
  /** Aborted by "건너뛰기", back, app lock or background. */
  readonly signal: AbortSignal;
  /** False once the selected model or account changed. */
  readonly isCurrent: () => boolean;
  readonly now?: () => string;
  readonly timeoutMs?: number;
  /** Called after each meal ends: finished meals and the total, for the progress ring. */
  readonly onProgress?: (finished: number, total: number) => void;
}

const STOPPING = new Set(['auth', 'quota', 'offline']);

/**
 * Meals with a lookup in progress in this app process. A meal listed twice, or asked
 * for again while its lookup runs (a second run, the detail button), is sent once.
 */
const inFlight = new Set<string>();

type MealStep =
  | MealMenuRecognitionOutcome
  /** Deleted meanwhile: counts as ended, nothing is sent for it. */
  | 'gone'
  | 'skipped'
  | 'not_consented';

/** One meal: prepare its photos, check consent again, send, then record the result. */
async function recognizeMeal(
  input: MealMenuRecognitionInput,
  mealId: string,
  run: { now: () => string; timeoutMs: number; live: () => boolean },
): Promise<MealStep> {
  const { now } = run;
  const stored = await input.store.readMeal(mealId);
  if (!run.live()) return 'skipped';
  if (!stored || !(await input.store.begin(mealId, now()))) return 'gone';
  // Cancellation can happen while SQLite saves the running state.
  if (!run.live()) {
    await input.store.clear(mealId);
    return 'skipped';
  }
  const plan = planMealMenuRecognitionPhotos(stored.photos);
  const attempt = new AbortController();
  const follow = () => attempt.abort();
  input.signal.addEventListener('abort', follow, { once: true });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    attempt.abort();
  }, run.timeoutMs);
  let jpegs: readonly string[] | null = null;
  let reply: ConversationPhotoReply | 'not_consented';
  try {
    jpegs = boundRecognitionPhotos(
      await input.photos.cleanPhotos(plan.photoIds).catch(() => []),
    );
    if (attempt.signal.aborted || !run.live()) reply = { status: 'cancelled' };
    else if (!jpegs) reply = { status: 'failed', reason: 'unavailable' };
    // Consent revoked during the run (or the photo preparation) stops it here, before
    // this meal's photos leave the device.
    else if (!(await input.consent.has(recognitionTarget(input.photoInput))))
      reply = 'not_consented';
    else if (!run.live()) reply = { status: 'cancelled' };
    else
      reply = await sendUntilAborted(
        () =>
          input.photoInput.send({
            jpegBase64s: jpegs!,
            prompt: MEAL_MENU_RECOGNITION_PROMPT,
            signal: attempt.signal,
            isCurrent: input.isCurrent,
          }),
        attempt.signal,
      );
  } finally {
    clearTimeout(timer);
    input.signal.removeEventListener('abort', follow);
  }
  const sent: Sent = {
    photoCount: plan.photoCount,
    sentCount: reply === 'not_consented' ? 0 : (jpegs?.length ?? 0),
  };
  if (reply === 'not_consented') {
    await input.store.clear(mealId);
    return 'not_consented';
  }
  if (!run.live() || (reply.status === 'cancelled' && !timedOut)) {
    await input.store.clear(mealId);
    return 'skipped';
  }
  let outcome: MealMenuRecognitionOutcome;
  if (timedOut) {
    outcome = { mealId, status: 'failed', reason: 'timeout', ...sent };
  } else if (reply.status === 'text') {
    const parsed = parseMealMenuRecognitionReply(reply.text);
    if (parsed.status === 'names') {
      const fill = await input.store.complete(mealId, parsed.names, now());
      outcome = fill
        ? {
            mealId,
            status: 'found',
            added: fill.added.length,
            overflow: fill.overflow,
            ...sent,
          }
        : { mealId, status: 'not_found', ...sent };
    } else
      outcome =
        parsed.status === 'not_found'
          ? { mealId, status: 'not_found', ...sent }
          : { mealId, status: 'failed', reason: 'invalid_response', ...sent };
  } else {
    const reason = reply.status === 'failed' ? reply.reason : 'unavailable';
    outcome =
      reason === 'refused'
        ? { mealId, status: 'not_found', ...sent }
        : { mealId, status: 'failed', reason, ...sent };
  }
  if (outcome.status === 'found') return outcome;
  if (outcome.status === 'not_found')
    await input.store.fail(mealId, 'not_found', now());
  else if (outcome.reason === 'unavailable') await input.store.clear(mealId);
  else await input.store.fail(mealId, outcome.reason, now());
  return outcome;
}

/**
 * Finds menu names for saved meals, one request per meal, one meal at a time. The
 * meals are already saved before this starts (SPEC D2): a failure, timeout, skip or
 * stopped app never removes a meal or changes a menu that is already there. Each
 * request carries only the fixed instruction and up to three photos re-encoded from
 * the clean stored copies; the meal time, slot, party size, existing menu, health
 * records and earlier conversation are never part of it. Reply text is parsed for
 * names and then dropped; it is not stored or logged.
 */
export async function runMealMenuRecognition(
  input: MealMenuRecognitionInput,
): Promise<MealMenuRecognitionRun> {
  const now = input.now ?? (() => new Date().toISOString());
  const timeoutMs = input.timeoutMs ?? MEAL_MENU_RECOGNITION_TIMEOUT_MS;
  const outcomes: MealMenuRecognitionOutcome[] = [];
  let finished = 0;
  const live = () => !input.signal.aborted && input.isCurrent();
  // Defense in depth: the gate already checked, but nothing leaves without a receipt.
  if (!(await input.consent.has(recognitionTarget(input.photoInput))))
    return { status: 'not_consented', outcomes };

  const mealIds = [...new Set(input.mealIds)];
  const total = mealIds.length;
  for (const mealId of mealIds) {
    if (!live()) return { status: 'skipped', outcomes };
    if (inFlight.has(mealId)) {
      // Another lookup is sending this meal; its result fills the meal once.
      input.onProgress?.(++finished, total);
      continue;
    }
    inFlight.add(mealId);
    let step: MealStep;
    try {
      step = await recognizeMeal(input, mealId, { now, timeoutMs, live });
    } finally {
      inFlight.delete(mealId);
    }
    if (step === 'skipped' || step === 'not_consented')
      return { status: step, outcomes };
    if (step !== 'gone') outcomes.push(step);
    input.onProgress?.(++finished, total);
    if (
      step !== 'gone' &&
      step.status === 'failed' &&
      STOPPING.has(step.reason)
    )
      return {
        status: 'stopped',
        stopReason: step.reason as 'auth' | 'quota' | 'offline',
        outcomes,
      };
  }
  return { status: 'finished', outcomes };
}
