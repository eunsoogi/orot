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
import { matchesSavedSearchGrant } from '../agent/execution/savedModelSearchChoices';
import { settingsSearchGrants } from '../agent/execution/settingsSearchGrants';
import { settingsConsentRecipient } from '../agent/execution/settingsConsentRecipient';
import { settingsConsentAuthority } from '../storage/settingsConsentAuthority';
import {
  canReuseConsent,
  consentRevision,
} from '../agent/execution/consentRevision';
import { publicMedicalQueryConsent } from '../agent/execution/publicMedicalQueryConsent';
import {
  coversLiveSearchResults,
  type LiveCommonPolicy,
} from '../voiceSettings/liveResponsesSettingsIdentity';

type SearchDependencies = {
  resolveSelection: typeof resolveSelectedAiProvider;
  readSelection: typeof providerSelectionStore.load;
  authority: () => Pick<
    ReturnType<typeof settingsConsentAuthority>,
    'current' | 'witness'
  >;
  selectionWitness: typeof providerSelectionStore.liveWitness;
  credential: typeof settingsConsentCredential;
  services: SettingsConsentReadServices;
  literature: typeof createEuropePmcMedicalEvidenceService;
};

const production: SearchDependencies = {
  resolveSelection: resolveSelectedAiProvider,
  readSelection: () => providerSelectionStore.load(),
  authority: () => settingsConsentAuthority('conversation'),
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
  if (!coversLiveSearchResults(policy) || !callCurrent()) return;
  try {
    const selectedCurrent = deps.selectionWitness();
    const revision = consentRevision();
    if (!selectedCurrent || !canReuseConsent()) return;
    const selected = await deps.readSelection();
    if (!selected || !selectedCurrent() || !callCurrent()) return;
    const recipient = settingsConsentRecipient(selected.providerId);
    if (!recipient) return;
    const authority = deps.authority();
    const [credential, state] = await Promise.all([
      deps.credential(selected.providerId),
      authority.current(),
    ]);
    if (!credential || !state) return;
    const authorityCurrent = authority.witness(state.generation);
    const current = () =>
      callCurrent() &&
      selectedCurrent() &&
      credential.isCurrent() &&
      authorityCurrent() &&
      canReuseConsent() &&
      consentRevision() === revision;
    if (!current()) return;

    // The native manifest is fixed at open. Prove saved grants locally and
    // leave model catalogs and transport availability to the actual tool call.
    const choices = settingsSearchGrants(
      {
        ...selected,
        recipient,
        authorityGeneration: state.generation,
        credentialEpoch: credential.epoch,
      },
      { web: true, medical: true },
    );
    const [webGranted, medicalGranted] = await Promise.all(
      choices.map(async ({ domain, grant }) => {
        try {
          const saved = await deps.services.readGrant('conversation', domain);
          return (
            !!saved &&
            matchesSavedSearchGrant(
              saved,
              grant.identity,
              grant.permissions[0]!,
            )
          );
        } catch {
          // An unreadable service row cannot register that service.
          return false;
        }
      }),
    );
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
          owner.identity.authorityGeneration !== state.generation ||
          owner.identity.credentialEpoch !== credential.epoch
        )
          return null;
        return { ...owner, isCurrent: () => current() && owner.isCurrent() };
      },
      readGrant: deps.services.readGrant,
    });
    const web = webGranted
      ? createPublicWebEvidence({
          selected: {
            provider: { id: selected.providerId },
            modelId: selected.modelId,
            recipient,
            remoteProcessing: true,
          },
          consent,
          async prepareSearch(signal) {
            if (!current() || signal.aborted) return;
            const resolved = await deps.resolveSelection();
            if (
              !current() ||
              signal.aborted ||
              resolved.status !== 'ready' ||
              !resolved.remoteProcessing ||
              resolved.provider.id !== selected.providerId ||
              resolved.modelId !== selected.modelId ||
              resolved.recipient !== recipient
            )
              return;
            return resolved.provider.searchPublicWeb?.bind(resolved.provider);
          },
        })
      : undefined;
    const medical = medicalGranted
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
