import type { SettingsConsentGrant } from '../agent/execution/settingsConsentGrant';
import { SETTINGS_CONSENT_CATALOG_VERSION } from '../agent/execution/settingsConsentCatalog';
import {
  isLiveCommonPolicy,
  liveResponsesPermissionVersion,
  liveResponsesProviderId,
  liveResponsesRecipient,
} from './liveResponsesSettingsIdentity';
import type { DeviceBinding } from './liveResponsesSettingsBinding';
import { liveConversationToolsDeviceWitnessMatches } from './liveConversationToolsDeviceWitness';
import { liveAggregateDeviceWitnessMatches } from './liveAggregateDeviceWitness';

/** A shared-catalog grant exists only for the atomically published Voice pair.
 * Its aggregate portion preserves the existing native witness, not generic authority. */
export async function liveResponsesActivePolicy(
  grant: SettingsConsentGrant | null,
  identity: DeviceBinding,
  voiceGeneration: string | undefined,
) {
  if (
    !grant ||
    grant.catalogVersion !== SETTINGS_CONSENT_CATALOG_VERSION ||
    grant.identity.providerId !== liveResponsesProviderId ||
    grant.identity.modelId !== identity.backendModel ||
    grant.identity.recipient !== liveResponsesRecipient ||
    grant.identity.authorityGeneration !== identity.generation ||
    grant.identity.credentialEpoch !== identity.credentialEpoch
  )
    return;
  const policy = liveResponsesPermissionVersion(grant.permissions);
  if (!policy) return;
  const needsCommonWitness = isLiveCommonPolicy(policy);
  if (needsCommonWitness && !voiceGeneration) return;
  // v4 and v5 have no heart-rate aggregate rule. The old witness still
  // applies to v2/v3 until those policies retire (#1131 PR 5).
  const needsAggregateWitness =
    policy !== 'interactive-v1' &&
    policy !== 'common-tools-v4' &&
    policy !== 'common-tools-v5';
  const version =
    policy === 'common-tools-v5'
      ? 'v5'
      : policy === 'common-tools-v4'
        ? 'v4'
        : 'v3';
  // Overlap independent device-witness Keychain reads when both apply (v3).
  const [commonOk, aggregateOk] = await Promise.all([
    needsCommonWitness && voiceGeneration
      ? liveConversationToolsDeviceWitnessMatches(
          identity,
          voiceGeneration,
          version,
        )
      : true,
    needsAggregateWitness ? liveAggregateDeviceWitnessMatches(identity) : true,
  ]);
  if (!commonOk || !aggregateOk) return;
  return policy;
}
