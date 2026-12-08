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
      readonly reason: Exclude<MealMenuRecognitionFailure, 'not_found'>;
    });

export type MealMenuRecognitionRun = {
  /**
   * `finished`: every meal was tried. `skipped`: "건너뛰기", back, app lock or
   * background, or a model/account change stopped it. `stopped`: sign-in, usage
   * limit or no connection; the remaining meals would fail the same way.
   * `not_consented`: no receipt for this account and model, so nothing was sent.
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

/** Resolves when the photo send ends or the attempt is aborted, whichever comes first. */
function sendUntilAborted(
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
  const total = input.mealIds.length;
  let finished = 0;
  const live = () => !input.signal.aborted && input.isCurrent();
  // Defense in depth: the gate already checked, but nothing leaves without a receipt.
  if (!(await input.consent.has(recognitionTarget(input.photoInput))))
    return { status: 'not_consented', outcomes };

  for (const mealId of input.mealIds) {
    if (!live()) return { status: 'skipped', outcomes };
    const stored = await input.store.readMeal(mealId);
    if (!stored || !(await input.store.begin(mealId, now()))) {
      // A meal deleted meanwhile counts as ended; nothing is sent for it.
      input.onProgress?.(++finished, total);
      continue;
    }
    const plan = planMealMenuRecognitionPhotos(stored.photos);
    const attempt = new AbortController();
    const follow = () => attempt.abort();
    input.signal.addEventListener('abort', follow, { once: true });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      attempt.abort();
    }, timeoutMs);
    let jpegs: readonly string[] | null = null;
    let reply: ConversationPhotoReply;
    try {
      jpegs = boundRecognitionPhotos(
        await input.photos.cleanPhotos(plan.photoIds).catch(() => []),
      );
      reply =
        jpegs && !attempt.signal.aborted
          ? await sendUntilAborted(
              () =>
                input.photoInput.send({
                  jpegBase64s: jpegs!,
                  prompt: MEAL_MENU_RECOGNITION_PROMPT,
                  signal: attempt.signal,
                  isCurrent: input.isCurrent,
                }),
              attempt.signal,
            )
          : attempt.signal.aborted
            ? { status: 'cancelled' }
            : { status: 'failed', reason: 'unavailable' };
    } finally {
      clearTimeout(timer);
      input.signal.removeEventListener('abort', follow);
    }
    const sent: Sent = {
      photoCount: plan.photoCount,
      sentCount: jpegs?.length ?? 0,
    };

    if (!live() || (reply.status === 'cancelled' && !timedOut)) {
      await input.store.clear(mealId);
      return { status: 'skipped', outcomes };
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
          : {
              mealId,
              status: 'failed',
              reason: STOPPING.has(reason)
                ? (reason as 'auth' | 'quota' | 'offline')
                : 'invalid_response',
              ...sent,
            };
    }
    if (outcome.status === 'not_found')
      await input.store.fail(mealId, 'not_found', now());
    if (outcome.status === 'failed')
      await input.store.fail(mealId, outcome.reason, now());
    outcomes.push(outcome);
    input.onProgress?.(++finished, total);
    if (outcome.status === 'failed' && STOPPING.has(outcome.reason))
      return {
        status: 'stopped',
        stopReason: outcome.reason as 'auth' | 'quota' | 'offline',
        outcomes,
      };
  }
  return { status: 'finished', outcomes };
}
