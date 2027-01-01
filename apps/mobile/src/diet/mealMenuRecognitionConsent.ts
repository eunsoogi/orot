import type { OutboundProcessingRequest } from '@orot/agent-runtime';
import { consentPermissionKey } from '../agent/execution/consentPermissionKey';
import {
  canReuseConsent,
  consentRevision,
} from '../agent/execution/consentRevision';
import { overseasTransferSelected } from '../agent/execution/overseasTransferSelection';
import {
  InferenceConsentReceiptsNotStored,
  type InferenceConsentReceipts,
} from '../agent/execution/rememberedInferenceConsent';

/**
 * Consent scope for sending meal photos to find menu names. It is separate from the
 * conversation photo grant (`conversation_direct_photo`): agreeing to send a photo in
 * a conversation never covers meal photos, and the other way round.
 *
 * It is given on the unified consent of the model that receives the photos. The receipt
 * is the SHA-256 of the existing permission key, which binds the provider (including the
 * account or active credential epoch when supplied), the model, the disclosed recipient
 * and this scope. A different account, key or model therefore needs its own consent. The
 * policy version changes with the disclosed amount; `v2` discloses every photo.
 * Receipts live in the existing `inference_consent_receipts` table, so "외부 전송
 * 동의 내역" clears them with every other remembered permission.
 */
export const mealMenuRecognitionConsentScope = Object.freeze({
  purpose: 'meal_menu_recognition',
  dataCategories: Object.freeze(['meal_photo']),
  policyVersion: 'clean-meal-photos-names-only-v2',
});

export interface MealMenuRecognitionTarget {
  readonly providerId: string;
  readonly modelId: string;
  readonly recipient: string;
  /** Where the photos go. Absent means that they leave the device. */
  readonly destination?: 'on-device' | 'remote';
}

/** `unreadable` is no answer: a lock or a storage failure hid the receipts. */
export type MealPhotoConsentState = 'granted' | 'missing' | 'unreadable';

export interface MealMenuRecognitionConsent {
  /** Whether photos may go to this exact account, model and recipient. */
  has(target: MealMenuRecognitionTarget): Promise<boolean>;
  /** The same answer, telling a missing consent from one that could not be read. */
  state(target: MealMenuRecognitionTarget): Promise<MealPhotoConsentState>;
  /** Whether this consent was given and not withdrawn. It is not enough to send:
   * `has` and `state` also need the overseas transfer row. */
  recorded(target: MealMenuRecognitionTarget): Promise<boolean>;
  /** Whether one earlier receipt still exists (it is gone after a withdrawal). */
  digestState(digest: string): Promise<MealPhotoConsentState>;
  /** Records the agreement given on the unified consent; returns its receipt digest.
   * More scopes of the same agreement are recorded with it or not at all. */
  grant(
    target: MealMenuRecognitionTarget,
    current?: () => boolean,
    more?: readonly PhotoScope[],
    proveMissing?: true,
  ): Promise<string | null>;
}

/** Metadata only: the permission key never contains photos or meal data. */
export const dayPhotoScope = {
  purpose: 'meal_photo_classification',
  dataCategories: ['day_photo_thumbnails'],
  policyVersion: 'day-jpeg-512-v1',
} as const;
type PhotoScope = typeof dayPhotoScope | typeof mealMenuRecognitionConsentScope;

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

type Destination = Pick<MealMenuRecognitionTarget, 'destination'>;
/** No transfer consent exists for photos that never leave this device. */
export const staysOnDevice = (target: Destination) =>
  target.destination === 'on-device';

/** A cleared receipt stays invalid for work started before the reset. */
export function captureMealMenuConsentValidity(target: Destination = {}) {
  if (staysOnDevice(target)) return () => true;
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
  /** `null` while no credential exists that a consent could belong to. */
  async function digestFor(
    target: MealMenuRecognitionTarget,
    scope = options.scope ?? mealMenuRecognitionConsentScope,
  ) {
    const epoch = await options.credentialEpoch?.(target.providerId);
    if (epoch === null) return null;
    const key = permissionKey(target, scope);
    if (!key) throw new Error('Meal menu permission is not declared.');
    const digest = await options.digest(
      epoch === undefined ? key : `${key}\ncredentialEpoch:${epoch}`,
    );
    if (!DIGEST.test(digest)) throw new Error('Invalid consent digest');
    return digest;
  }
  async function read(
    resolve: () => Promise<string | null>,
  ): Promise<MealPhotoConsentState> {
    const valid = captureMealMenuConsentValidity();
    if (!valid()) return 'missing';
    try {
      const digest = await resolve();
      // SQLite may finish reading before reset, but deliver its result afterward.
      return digest && (await options.receipts.has(digest)) && valid()
        ? 'granted'
        : 'missing';
    } catch {
      return 'unreadable';
    }
  }
  const state = async (
    target: MealMenuRecognitionTarget,
  ): Promise<MealPhotoConsentState> =>
    staysOnDevice(target)
      ? 'granted'
      : read(async () =>
          (await overseasTransferSelected()) ? digestFor(target) : null,
        );
  return {
    state,
    has: async target => (await state(target)) === 'granted',
    recorded: async target =>
      staysOnDevice(target) ||
      (await read(() => digestFor(target))) === 'granted',
    digestState: async digest =>
      DIGEST.test(digest) ? read(async () => digest) : 'missing',
    async grant(target, current = () => true, more = [], proveMissing) {
      const liveConsent = captureMealMenuConsentValidity();
      const valid = () => liveConsent() && current();
      if (staysOnDevice(target) || !valid()) return null;
      try {
        const digest = await digestFor(target);
        if (!digest) return null;
        const others: string[] = [];
        for (const scope of more) {
          const other = await digestFor(target, scope);
          if (!other) return null;
          others.push(other);
        }
        await options.receipts.save(digest, valid, others, proveMissing);
        return valid() ? digest : null;
      } catch (error) {
        if (proveMissing && error instanceof InferenceConsentReceiptsNotStored)
          throw error;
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
