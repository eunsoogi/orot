import type { OutboundProcessingRequest } from '@orot/agent-runtime';
import { consentPermissionKey } from '../agent/execution/consentPermissionKey';
import {
  canReuseConsent,
  consentRevision,
} from '../agent/execution/consentRevision';
import type { InferenceConsentReceipts } from '../agent/execution/rememberedInferenceConsent';

/**
 * Consent scope for sending meal photos to find menu names. It is separate from the
 * conversation photo grant (`conversation_direct_photo`): agreeing to send a photo in
 * a conversation never covers meal photos, and the other way round.
 *
 * The receipt is the SHA-256 of the existing permission key, which binds the provider
 * (including the account or active credential epoch when supplied), the model, the
 * disclosed recipient and this scope. A different account, key or model therefore asks
 * again. The policy version changes with the disclosed amount: `v1` promised at most three
 * photos per meal, so its receipts do not cover `v2`, which discloses every photo.
 * Receipts live in the existing `inference_consent_receipts` table, so "외부 전송
 * 동의 내역" clears them with every other remembered permission.
 */
export const mealMenuRecognitionConsentScope = Object.freeze({
  purpose: 'meal_menu_recognition',
  dataCategories: Object.freeze(['meal_photo']),
  policyVersion: 'clean-meal-photos-names-only-v2',
});

/** The text before that: at most three photos per meal. It no longer allows a request. */
const earlierConsentScope = Object.freeze({
  ...mealMenuRecognitionConsentScope,
  policyVersion: 'clean-meal-photos-names-only-v1',
});
/**
 * Its digest is stored beside the receipts once registration has asked about the changed
 * text. It is not a permission key, so it grants nothing, and clearing the receipts
 * removes it together with the earlier agreements it is about.
 */
const EARLIER_QUESTION = 'meal_menu_recognition:earlier-text-asked:v2';

export interface MealMenuRecognitionTarget {
  readonly providerId: string;
  readonly modelId: string;
  readonly recipient: string;
}

export interface MealMenuRecognitionConsent {
  /** Whether this exact account, model and recipient already agreed. */
  has(target: MealMenuRecognitionTarget): Promise<boolean>;
  /** Whether an earlier receipt still exists (it is gone after revocation). */
  hasDigest(digest: string): Promise<boolean>;
  /** Records the agreement given on the consent step; returns its receipt digest. */
  grant(
    target: MealMenuRecognitionTarget,
    current?: () => boolean,
  ): Promise<string | null>;
  /**
   * Whether this target was agreed under the earlier text and registration has not asked
   * about the change yet. Registration never opens the consent step otherwise (#3878).
   */
  earlierQuestionOpen(target: MealMenuRecognitionTarget): Promise<boolean>;
  /** Registration asked once, for every target; the answer does not matter. */
  closeEarlierQuestion(): Promise<void>;
}

/** Metadata only: the permission key never contains photos or meal data. */
export const dayPhotoScope = {
  purpose: 'meal_photo_classification',
  dataCategories: ['day_photo_thumbnails'],
  policyVersion: 'day-jpeg-512-v1',
} as const;
type PhotoScope =
  | typeof dayPhotoScope
  | typeof mealMenuRecognitionConsentScope
  | typeof earlierConsentScope;

function permissionKey(target: MealMenuRecognitionTarget, scope: PhotoScope) {
  const request: OutboundProcessingRequest = {
    operationRunId: 'meal-menu-recognition-permission',
    providerId: target.providerId,
    modelId: target.modelId,
    recipient: target.recipient,
    remoteProcessing: true,
    consentScope: {
      ...scope,
      dataCategories: [...scope.dataCategories],
    },
    allowedScope: { sourceKinds: [] },
    payload: { messages: [] },
    signal: new AbortController().signal,
  };
  return consentPermissionKey(request);
}

const DIGEST = /^[a-f0-9]{64}$/;

/** A cleared receipt stays invalid for work started before the reset. */
export function captureMealMenuConsentValidity() {
  const revision = consentRevision();
  return () => canReuseConsent() && consentRevision() === revision;
}

export function createMealMenuRecognitionConsent(options: {
  readonly scope?: PhotoScope;
  readonly receipts: InferenceConsentReceipts;
  readonly digest: (permission: string) => Promise<string>;
  /** Resolves an active key epoch for providers whose identifier does not embed
   * the credential identity; `null` means no usable credential, `undefined` leaves
   * the permission key unchanged. */
  readonly credentialEpoch?: (
    providerId: string,
  ) => Promise<string | null | undefined>;
}): MealMenuRecognitionConsent {
  async function digestFor(
    target: MealMenuRecognitionTarget,
    scope: PhotoScope = options.scope ?? mealMenuRecognitionConsentScope,
  ) {
    const epoch = options.credentialEpoch
      ? await options.credentialEpoch(target.providerId)
      : undefined;
    if (epoch === null) throw new Error('Meal menu credential is unavailable.');
    const key = permissionKey(target, scope);
    if (!key) throw new Error('Meal menu permission is not declared.');
    const material =
      typeof epoch === 'string' ? `${key}\ncredentialEpoch:${epoch}` : key;
    const digest = await options.digest(material);
    if (!DIGEST.test(digest)) throw new Error('Invalid consent digest');
    return digest;
  }
  async function hasDigest(
    digest: string,
    valid = captureMealMenuConsentValidity(),
  ) {
    if (!valid() || !DIGEST.test(digest)) return false;
    try {
      // SQLite may finish reading before reset, but deliver its result afterward.
      return (await options.receipts.has(digest)) && valid();
    } catch {
      return false;
    }
  }
  async function has(target: MealMenuRecognitionTarget, scope?: PhotoScope) {
    const valid = captureMealMenuConsentValidity();
    if (!valid()) return false;
    try {
      return await hasDigest(await digestFor(target, scope), valid);
    } catch {
      return false;
    }
  }
  return {
    has: target => has(target),
    async earlierQuestionOpen(target) {
      if (!(await has(target, earlierConsentScope))) return false;
      // Asking twice is worse than not asking, so an unreadable mark counts as asked.
      try {
        return !(await options.receipts.has(
          await options.digest(EARLIER_QUESTION),
        ));
      } catch {
        return false;
      }
    },
    async closeEarlierQuestion() {
      const valid = captureMealMenuConsentValidity();
      await options.receipts.save(
        await options.digest(EARLIER_QUESTION),
        valid,
      );
    },
    hasDigest: digest => hasDigest(digest),
    async grant(target, current = () => true) {
      const liveConsent = captureMealMenuConsentValidity();
      const valid = () => liveConsent() && current();
      if (!valid()) return null;
      try {
        const digest = await digestFor(target);
        await options.receipts.save(digest, valid);
        return valid() ? digest : null;
      } catch {
        return null;
      }
    },
  };
}

/** Production consent: CryptoKit digests and the app's encrypted receipt table. */
export function localMealMenuRecognitionConsent(
  scope: PhotoScope = mealMenuRecognitionConsentScope,
): MealMenuRecognitionConsent {
  const { inferenceConsentReceipts } =
    require('../storage/inferenceConsentStorage') as typeof import('../storage/inferenceConsentStorage');
  const { fingerprintConsentSnapshot } =
    require('../agent/execution/consentFingerprint') as typeof import('../agent/execution/consentFingerprint');
  const { photoConsentCredentialEpoch } =
    require('../aiFeatures/integration/conversationModelPhotoInput') as typeof import('../aiFeatures/integration/conversationModelPhotoInput');
  return createMealMenuRecognitionConsent({
    scope,
    receipts: inferenceConsentReceipts,
    digest: fingerprintConsentSnapshot,
    credentialEpoch: photoConsentCredentialEpoch,
  });
}
