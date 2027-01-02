import {
  createSettingsConsentAuthorization,
  type SettingsConsentOwner,
} from '../agent/execution/settingsConsentAuthorization';
import { supportsSettingsConsentScope } from '../agent/execution/settingsConsentScope';
import type { SettingsConsentReadServices } from '../agent/execution/SettingsConsentReadServices';
import {
  SETTINGS_CONSENT_CATALOG_VERSION,
  settingsPermissionsForFeature,
} from '../agent/execution/settingsConsentCatalog';
import {
  liveVoiceAudioPurpose,
  liveVoiceModelId,
  liveVoiceProviderId,
  liveVoiceRecipient,
} from '../agent/execution/liveVoiceSettingsIdentity';
import { overseasTransferSelected } from '../agent/execution/overseasTransferSelection';
import { liveAudioAuthority } from './liveResponsesSettingsState';

export type LiveVoiceConsentPresentation = {
  readonly kind: 'authorized' | 'required';
  readonly current: () => boolean;
};

/** Only confirmed permission or confirmed absence supports a specific notice.
 * The shared read-only scope check remains the sole positive permission proof;
 * missing and unreadable settings are different outcomes for presentation. */
export async function liveVoiceConsentPresentation(
  services: SettingsConsentReadServices,
  credentialEpoch: string,
  signal: AbortSignal,
  current: () => boolean,
): Promise<LiveVoiceConsentPresentation | undefined> {
  const state = await liveAudioAuthority().reviewPresentationState();
  const sameAuthority = () =>
    !signal.aborted && current() && state?.current() === true;
  if (!state || !sameAuthority()) return;
  if (state.kind === 'unset' || state.kind === 'revoked')
    return { kind: 'required', current: sameAuthority };
  if (state.kind !== 'active') return;

  const audio = settingsPermissionsForFeature(
    'voice',
    liveVoiceProviderId,
  ).find(permission => permission.purpose === liveVoiceAudioPurpose);
  if (!audio) return;
  let observed: SettingsConsentOwner | undefined;
  let selected: boolean | undefined;
  let row: 'present' | 'unset' | 'unreadable' | undefined;
  const port = createSettingsConsentAuthorization({
    catalogVersion: SETTINGS_CONSENT_CATALOG_VERSION,
    resolveOwner: async request => {
      const owner = await services.resolveOwner(request);
      if (owner?.identity.credentialEpoch !== credentialEpoch) return null;
      observed = owner;
      return owner;
    },
    readGrant: async (slot, domain) => {
      if (services.readReviewGrant) {
        const result = await services.readReviewGrant(slot, domain);
        row = result.status;
        return result.status === 'present' ? result.grant : null;
      }
      const grant = await services.readGrant(slot, domain);
      if (grant) row = 'present';
      return grant;
    },
    overseasTransferSelected: async () => {
      selected = await (
        services.overseasTransferSelected ?? overseasTransferSelected
      )();
      return selected;
    },
  });
  const covered = await supportsSettingsConsentScope(port, {
    operationRunId: 'voice-settings-audio-presentation',
    providerId: liveVoiceProviderId,
    modelId: liveVoiceModelId,
    recipient: liveVoiceRecipient,
    remoteProcessing: true,
    consentScope: {
      purpose: audio.purpose,
      policyVersion: audio.policyVersion,
      dataCategories: audio.dataCategories,
    },
    allowedScope: { sourceKinds: [] },
    signal,
  });
  const proof = observed;
  const retained = () => sameAuthority() && proof?.isCurrent() === true;
  if (!retained()) return;
  if (covered) return { kind: 'authorized', current: retained };
  if (selected === false || row === 'unset' || row === 'present')
    return { kind: 'required', current: retained };
}
