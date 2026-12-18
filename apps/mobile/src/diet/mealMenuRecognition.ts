import type { ConversationPhotoReply } from '../aiFeatures/integration/conversationModelPhotoInput';
import {
  captureMealMenuConsentValidity,
  type MealMenuRecognitionConsent,
} from './mealMenuRecognitionConsent';
import {
  recognitionTarget,
  type SupportedPhotoInput,
} from './mealMenuRecognitionGate';
import {
  boundRecognitionPhotos,
  planMealMenuRecognitionPhotos,
  type MealMenuRecognitionPhotoSource,
} from './mealMenuRecognitionPhotos';
import type { ResolveMealMenuCatalog } from './mealMenuCatalog';
import { analyzeMealPhotos } from './mealMenuRecognitionSend';
import { completeMealMenuReply } from './mealMenuRecognitionResult';
import type {
  MealMenuRecognitionFailure,
  MealMenuRecognitionStore,
} from './mealMenuRecognitionStore';

/** SPEC 4.3 timeout for each meal. */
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
      /** `unavailable` leaves no saved analysis state, allowing a retry from detail. */
      readonly reason:
        Exclude<MealMenuRecognitionFailure, 'not_found'> | 'unavailable';
    });

export type MealMenuRecognitionRun = {
  /**
   * `finished` tried all meals. `skipped` means cancellation or a selection change.
   * `stopped` means a shared provider failure. `not_consented` means no current grant.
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
  readonly resolveCatalog?: ResolveMealMenuCatalog;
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

/** Claim meal IDs across runs so concurrent lookups cannot send twice. */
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
  run: {
    now: () => string;
    timeoutMs: number;
    live: () => boolean;
    consentValid: () => boolean;
  },
): Promise<MealStep> {
  const { now } = run;
  const stored = await input.store.readMeal(mealId);
  if (!run.live()) return 'skipped';
  const startedAt = now();
  if (!stored || !(await input.store.begin(mealId, startedAt))) return 'gone';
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
  // Assigned by the prepare step; widened so TypeScript keeps the closure write.
  let jpegs = null as readonly string[] | null;
  let reply: ConversationPhotoReply | 'not_consented';
  try {
    reply = await analyzeMealPhotos(
      input,
      run,
      attempt.signal,
      async () =>
        (jpegs = boundRecognitionPhotos(
          await input.photos.cleanPhotos(plan.photoIds).catch(() => []),
        )),
    );
  } finally {
    clearTimeout(timer);
    input.signal.removeEventListener('abort', follow);
  }
  if (reply === 'not_consented' || !run.consentValid()) {
    await input.store.clear(mealId);
    return 'not_consented';
  }
  if (!run.live() || (reply.status === 'cancelled' && !timedOut)) {
    await input.store.clear(mealId);
    return 'skipped';
  }
  const sent: Sent = {
    photoCount: plan.photoCount,
    sentCount: jpegs?.length ?? 0,
  };
  let outcome: MealMenuRecognitionOutcome;
  if (timedOut) {
    outcome = { mealId, status: 'failed', reason: 'timeout', ...sent };
  } else if (reply.status === 'text') {
    const current = () => run.live() && run.consentValid();
    // Match only the clean photo prefix used by this request. Label text never
    // joins the provider prompt and is never retained after local matching.
    const labelSource = input.photos.packageLabelGroups?.bind(input.photos);
    const sentIds = plan.photoIds.slice(0, sent.sentCount);
    const parsed = await completeMealMenuReply(
      input,
      stored,
      reply.text,
      current,
      now,
      { ids: sentIds, startedAt },
      labelSource ? () => labelSource(sentIds) : undefined,
    );
    if (parsed.fill === 'source_retired') return 'skipped';
    if (!parsed.fill && !current()) {
      await input.store.clear(mealId);
      return run.consentValid() ? 'skipped' : 'not_consented';
    }
    outcome = parsed.fill
      ? {
          mealId,
          status: 'found',
          added: parsed.fill.added.length,
          overflow: parsed.fill.overflow,
          ...sent,
        }
      : parsed.status === 'invalid_response'
        ? { mealId, status: 'failed', reason: 'invalid_response', ...sent }
        : { mealId, status: 'not_found', ...sent };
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
 * Processes saved meals sequentially (SPEC D2), preserving existing menu names.
 * Only the fixed prompt and three or fewer clean photos leave the device.
 * Raw replies are discarded after parsing.
 */
export async function runMealMenuRecognition(
  input: MealMenuRecognitionInput,
): Promise<MealMenuRecognitionRun> {
  const now = input.now ?? (() => new Date().toISOString());
  const timeoutMs = input.timeoutMs ?? MEAL_MENU_RECOGNITION_TIMEOUT_MS;
  const outcomes: MealMenuRecognitionOutcome[] = [];
  let finished = 0;
  const live = () => !input.signal.aborted && input.isCurrent();
  const consentValid = captureMealMenuConsentValidity();
  // Defense in depth: the gate already checked, but nothing leaves without a receipt.
  if (
    !(await input.consent.has(recognitionTarget(input.photoInput))) ||
    !consentValid()
  )
    return { status: 'not_consented', outcomes };

  const mealIds = [...new Set(input.mealIds)];
  const total = mealIds.length;
  const run = { now, timeoutMs, live, consentValid };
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
      step = await recognizeMeal(input, mealId, run);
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
