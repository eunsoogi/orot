import type { EvidenceReference } from '@orot/agent-runtime';
import { resolveSelectedAiProvider } from '../aiFeatures/integration/provider';
import { referenceOnly } from '../diseaseHypotheses/resultValidation';
import { createPublicWebEvidence } from '../aiFeatures/integration/publicWebEvidence';
import { createExternalConversationEvidence } from '../aiFeatures/integration/externalConversationEvidence';
import { createEuropePmcMedicalEvidenceService } from '../externalMedicalEvidence/europePmc';
import { providerSelectionStore } from '../providers/selection/keychainSelectionStore';
import { createSettingsConsentAuthorization } from '../agent/execution/settingsConsentAuthorization';
import { SETTINGS_CONSENT_CATALOG_VERSION } from '../agent/execution/settingsConsentCatalog';
import {
  productionSettingsConsentReadServices,
  type SettingsConsentReadServices,
} from '../agent/execution/SettingsConsentReadServices';
import { settingsConsentCredential } from '../agent/execution/settingsConsentCredential';
import { readSavedModelSearchChoices } from '../agent/execution/savedModelSearchChoices';
import { publicMedicalQueryConsent } from '../agent/execution/publicMedicalQueryConsent';
import type { LiveCommonPolicy } from '../voiceSettings/liveResponsesSettingsIdentity';

type SearchDependencies = {
  resolveSelection: typeof resolveSelectedAiProvider;
  selectionWitness: typeof providerSelectionStore.liveWitness;
  credential: typeof settingsConsentCredential;
  services: SettingsConsentReadServices;
  literature: typeof createEuropePmcMedicalEvidenceService;
};

const production: SearchDependencies = {
  resolveSelection: resolveSelectedAiProvider,
  selectionWitness: () => providerSelectionStore.liveWitness(),
  credential: settingsConsentCredential,
  services: productionSettingsConsentReadServices,
  literature: createEuropePmcMedicalEvidenceService,
};

/** Capture names once per call. The shared adapters still reprove each
 * service's current Settings owner and the exact controlled query at dispatch. */
export async function prepareLiveConversationSearch(
  policy: LiveCommonPolicy,
  callCurrent: () => boolean,
  deps = production,
) {
  if (policy !== 'common-tools-v5' || !callCurrent()) return;
  try {
    const selectedCurrent = deps.selectionWitness();
    if (!selectedCurrent) return;
    const selected = await deps.resolveSelection();
    if (selected.status !== 'ready' || !selectedCurrent() || !callCurrent())
      return;
    const credential = await deps.credential(selected.provider.id);
    if (!credential) return;
    const current = () =>
      callCurrent() && selectedCurrent() && credential.isCurrent();
    const signal = new AbortController().signal;
    const [webChoice, medicalChoice] = await Promise.all([
      readSavedModelSearchChoices(
        deps.services,
        selected.option,
        signal,
        'web',
      ),
      readSavedModelSearchChoices(
        deps.services,
        selected.option,
        signal,
        'medical',
      ),
    ]);
    if (!current()) return;

    const consent = createSettingsConsentAuthorization({
      catalogVersion: SETTINGS_CONSENT_CATALOG_VERSION,
      async resolveOwner(request) {
        if (!current()) return null;
        const owner = await deps.services.resolveOwner(request);
        if (
          !current() ||
          owner?.slot !== 'conversation' ||
          (owner.domain !== 'public-web' &&
            owner.domain !== 'medical-search') ||
          owner.identity.credentialEpoch !== credential.epoch
        )
          return null;
        return { ...owner, isCurrent: () => current() && owner.isCurrent() };
      },
      readGrant: deps.services.readGrant,
    });
    const web =
      webChoice?.current() && webChoice.choices.web
        ? createPublicWebEvidence({ selected, consent })
        : undefined;
    const medical =
      medicalChoice?.current() && medicalChoice.choices.medical
        ? createExternalConversationEvidence(
            deps.literature(),
            publicMedicalQueryConsent(consent),
          )
        : undefined;
    return {
      // The order matches the canonical registration and native attestation.
      tools: [web?.tool, medical?.tool].filter(tool => tool !== undefined),
      validates(item: EvidenceReference) {
        const reference = referenceOnly(item);
        return (
          web?.validates(reference) === true ||
          medical?.validates(reference) === true
        );
      },
    };
  } catch {
    // Unreadable Conversation settings do not block the existing Live reads.
    return;
  }
}
