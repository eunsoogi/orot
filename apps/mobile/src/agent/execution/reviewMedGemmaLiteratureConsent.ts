import { t } from '../../i18n';
import { settingsConsentAuthority } from '../../storage/settingsConsentAuthority';
import { settingsConsentRepository } from '../../storage/settingsConsentRepository';
import { canReuseConsent, consentRevision } from './consentRevision';
import {
  medGemmaLiteratureIdentity,
  medGemmaLiteratureSlot,
} from './ownedMedGemmaMedicalConsent';
import {
  publicSearchSettingsPermissions,
  SETTINGS_CONSENT_CATALOG_VERSION,
} from './settingsConsentCatalog';
import type { SettingsDisclosureSummary } from './settingsDisclosureSummary';

const domain = 'medical-search';

/** A captured native Settings scene lease, not an inference request or provider ID. */
export interface MedGemmaLiteratureReviewScene {
  readonly signal: AbortSignal;
  isCurrent(): boolean;
  subscribeInvalidation(listener: () => void): () => void;
}

/** Private Settings composition. Pass useSettingsDisclosure().confirmDisclosure,
 * never invoke this from a model/tool request or background lifecycle callback. */
export async function reviewMedGemmaLiteratureConsent(
  scene: MedGemmaLiteratureReviewScene,
  confirmDisclosure: (
    summary: SettingsDisclosureSummary,
    signal: AbortSignal,
  ) => Promise<boolean>,
): Promise<boolean> {
  const revision = consentRevision();
  const controller = new AbortController();
  const abort = () => controller.abort();
  const current = () =>
    !scene.signal.aborted &&
    !controller.signal.aborted &&
    canReuseConsent() &&
    consentRevision() === revision &&
    scene.isCurrent();
  if (!current()) return false;
  scene.signal.addEventListener('abort', abort, { once: true });
  const unsubscribe = scene.subscribeInvalidation(abort);
  try {
    if (
      !current() ||
      !(await confirmDisclosure(
        {
          providerId: medGemmaLiteratureIdentity.providerId,
          modelId: medGemmaLiteratureIdentity.modelId,
          recipient: medGemmaLiteratureIdentity.recipient,
          subtitle: t('modelSettings.consentMedicalTitle'),
          information: t('modelSettings.consentJointMedical'),
          notice: t('modelSettings.consentContinuing'),
        },
        controller.signal,
      )) ||
      !current()
    )
      return false;

    return await persistLiteratureGrant(current);
  } finally {
    unsubscribe();
    scene.signal.removeEventListener('abort', abort);
  }
}

/** A host object must be delivered by the same native-owned Settings runtime,
 * not reconstructed from a bridge event, selector result, or serialized value. */
interface NativeConfirmedLiteratureReview {
  claim(): (() => boolean) | undefined;
  finish(): void;
}

/** Arm before opening native disclosure so clearing permissions while it is
 * displayed cannot be mistaken for a new affirmative decision. The native
 * review callback is the only intended consumer, with no model or query data. */
export function prepareNativeMedGemmaLiteratureConsent() {
  const revision = consentRevision();
  let consumed = false;
  const current = () => canReuseConsent() && consentRevision() === revision;
  return async (receipt: NativeConfirmedLiteratureReview): Promise<boolean> => {
    if (consumed) return false;
    consumed = true;
    try {
      if (!current()) return false;
      const owned = receipt.claim();
      if (!owned) return false;
      return await persistLiteratureGrant(() => current() && owned());
    } finally {
      receipt.finish();
    }
  };
}

async function persistLiteratureGrant(
  current: () => boolean,
): Promise<boolean> {
  if (!current()) return false;
  const grants = await settingsConsentRepository();
  if (!current()) return false;
  const authority = settingsConsentAuthority(medGemmaLiteratureSlot);
  const { next } = await authority.suspendForJointReplacement(current);
  const token = `${next.generation}-${domain}`;
  let activated = false;
  try {
    if (!current()) return false;
    await grants.stage(
      medGemmaLiteratureSlot,
      token,
      {
        version: 1,
        catalogVersion: SETTINGS_CONSENT_CATALOG_VERSION,
        identity: {
          ...medGemmaLiteratureIdentity,
          authorityGeneration: next.generation,
        },
        permissions: [publicSearchSettingsPermissions.medical],
      },
      domain,
    );
    if (!current()) return false;
    await grants.activateJointScopes(
      [{ slot: medGemmaLiteratureSlot, token, domain }],
      current,
      true,
    );
    activated = true;
    return await authority.complete(next, async () => current());
  } finally {
    if (!activated) await grants.cancel(token);
  }
}
