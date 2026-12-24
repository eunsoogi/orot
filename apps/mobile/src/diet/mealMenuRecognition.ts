import {
  alwaysOpen,
  RESEND_CUT_OFF_REQUEST,
  throughPauses,
  type MealMenuAnalysisAccess,
} from './mealMenuAnalysisAccess';
import {
  captureMealMenuConsentValidity,
  type MealMenuRecognitionConsent,
} from './mealMenuRecognitionConsent';
import {
  recognitionTarget,
  type SupportedPhotoInput,
} from './mealMenuRecognitionGate';
import type { MealMenuRecognitionPhotoSource } from './mealMenuRecognitionPhotos';
import type { ResolveMealMenuCatalog } from './mealMenuCatalog';
import {
  isStopping,
  recognizeMeal,
  type MealStep,
} from './mealMenuRecognitionMeal';
import type {
  MealMenuRecognitionFailure,
  MealMenuRecognitionStore,
} from './mealMenuRecognitionStore';

/** SPEC 4.3 timeout for each request; a meal with many photos has several. */
export const MEAL_MENU_RECOGNITION_TIMEOUT_MS = 30_000;

type Sent = {
  readonly photoCount: number;
  readonly sentCount: number;
  /** Photos whose request brought a readable answer. */
  readonly usedCount: number;
};
export type MealMenuFoundOutcome = Sent & {
  readonly mealId: string;
  readonly status: 'found';
  readonly added: number;
  /** New names left out by the 12-item limit. */
  readonly overflow: number;
  /** A shared failure ended the run after these names were saved. */
  readonly stopReason?: 'auth' | 'quota' | 'offline';
};
export type MealMenuRecognitionOutcome =
  | MealMenuFoundOutcome
  | (Sent & { readonly mealId: string; readonly status: 'not_found' })
  | (Sent & {
      readonly mealId: string;
      readonly status: 'failed';
      /** `unavailable` leaves no saved analysis state, allowing a retry from detail. */
      readonly reason:
        Exclude<MealMenuRecognitionFailure, 'not_found'> | 'unavailable';
    });

export type MealMenuPhotoProgress = {
  readonly mealId: string;
  readonly photoCount: number;
  /** Photos up to and including the request on its way. */
  readonly reached: number;
  /** Whether this meal needs more than one request. */
  readonly split: boolean;
  /** What is already saved, for a screen that closes before the run ends. */
  readonly soFar: MealMenuFoundOutcome | null;
};

export type MealMenuRecognitionRun = {
  /**
   * `finished` tried all meals. `skipped` means cancellation or a selection change.
   * `stopped` means a shared provider failure. `not_consented` means no current grant.
   */
  readonly status: 'finished' | 'skipped' | 'stopped' | 'not_consented';
  readonly stopReason?: 'auth' | 'quota' | 'offline';
  /** Meals that ended, in order. A skipped meal is listed only when some of its
   * photos were already used. */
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
  /** Aborted by "건너뛰기" or closing the screen, never by an app switch or a lock. */
  readonly signal: AbortSignal;
  /** Pauses the run while the app is away or locked. Without it nothing pauses. */
  readonly access?: MealMenuAnalysisAccess;
  /** Rechecked with the consent before each request; false once the setting is off. */
  readonly allowed?: () => Promise<boolean>;
  /** Overrides `RESEND_CUT_OFF_REQUEST`. */
  readonly resendCutOff?: boolean;
  /** False once the selected model or account changed. */
  readonly isCurrent: () => boolean;
  readonly now?: () => string;
  readonly timeoutMs?: number;
  /** Called after each meal ends: finished meals and the total, for the progress ring. */
  readonly onProgress?: (finished: number, total: number) => void;
  /** Called for each request of a meal, before it is sent and after its answer. */
  readonly onPhotos?: (progress: MealMenuPhotoProgress) => void;
}

/** Claim meal IDs across runs so concurrent lookups cannot send twice. */
const inFlight = new Set<string>();

/**
 * Processes saved meals sequentially (SPEC D2), preserving existing menu names.
 * Every request carries only the fixed prompt and three or fewer clean photos.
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
  const access = input.access ?? alwaysOpen;
  const agreed = await throughPauses(
    access,
    input.signal,
    () => input.consent.has(recognitionTarget(input.photoInput)),
    Boolean,
  );
  if (!agreed || !consentValid()) return { status: 'not_consented', outcomes };

  const mealIds = [...new Set(input.mealIds)];
  const total = mealIds.length;
  const run = {
    now,
    timeoutMs,
    live,
    consentValid,
    access,
    resendCutOff: input.resendCutOff ?? RESEND_CUT_OFF_REQUEST,
  };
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
    const { outcome, end } = step;
    if (outcome) outcomes.push(outcome);
    if (end === 'skipped' || end === 'not_consented')
      return { status: end, outcomes };
    input.onProgress?.(++finished, total);
    const reason =
      outcome?.status === 'failed'
        ? outcome.reason
        : outcome?.status === 'found'
          ? outcome.stopReason
          : undefined;
    if (reason && isStopping(reason))
      return { status: 'stopped', stopReason: reason, outcomes };
  }
  return { status: 'finished', outcomes };
}
