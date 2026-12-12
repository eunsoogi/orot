import type {
  EvidenceSearchRequest,
  EvidenceSearchTool,
} from '@orot/agent-runtime';
import {
  isCatalogDomainPermission,
  SETTINGS_CONSENT_CATALOG_VERSION,
} from '../agent/execution/settingsConsentCatalog';
import type { SettingsConsentGrant } from '../agent/execution/settingsConsentGrant';
import { settingsConsentAuthority } from '../storage/settingsConsentAuthority';
import { settingsConsentRepository } from '../storage/settingsConsentRepository';
import type { LiveCommonRegistration } from '../voiceConversation/liveCommonRegistrationTypes';
import type { LiveResponsesSettings } from './liveResponsesSettings';
import {
  liveResponsesPermissionVersion,
  liveResponsesProviderId,
  liveResponsesRecipient,
  liveResponsesSlot,
} from './liveResponsesSettingsIdentity';

type Active = Extract<LiveResponsesSettings, { kind: 'active' }>;
type Read = Readonly<{
  registration: LiveCommonRegistration;
  tool: Pick<EvidenceSearchTool, 'id' | 'sourceKind'>;
  request: EvidenceSearchRequest;
  current(): boolean;
  protectedDataAvailable(): Promise<boolean>;
}>;

function permission(grant: SettingsConsentGrant, read: Read) {
  const { registration, tool } = read;
  const { identity, permissions } = grant;
  if (
    identity.providerId !== registration.providerId ||
    identity.recipient !== registration.recipient ||
    identity.modelId !== registration.backendModel ||
    identity.credentialEpoch !== registration.credentialEpoch ||
    identity.authorityGeneration !== registration.generation
  )
    return 'mismatch';
  if (
    grant.catalogVersion !== SETTINGS_CONSENT_CATALOG_VERSION ||
    !permissions.every(row =>
      isCatalogDomainPermission(
        liveResponsesSlot,
        'model',
        row,
        identity.providerId,
      ),
    )
  )
    return 'unavailable';
  const version = liveResponsesPermissionVersion(permissions);
  if (!version) return 'unavailable';
  const policy =
    registration.policy !== 'common-tools-v3'
      ? 'local-artifacts-v1'
      : 'local-records-v1';
  const covers = permissions.some(
    row =>
      row.purpose === 'record_conversation' &&
      row.policyVersion === policy &&
      row.sourceKinds.includes(tool.sourceKind),
  );
  if (!covers) return 'insufficient';
  return version === registration.policy ? 'allowed' : 'mismatch';
}

/** The caller has already matched the stock parser, scope and exact native
 * challenge. This local check never authorizes sending the result. */
export async function reviewLiveRegisteredRead(selection: Active, read: Read) {
  const { registration, tool, request } = read;
  const { signal } = request;
  const retired = () => {
    if (signal.aborted) return 'cancelled' as const;
    if (!read.current() || !selection.current()) return 'expired' as const;
  };
  try {
    const stopped = retired();
    if (stopped) return { status: stopped };
    if (
      !request.allowedScope.sourceKinds.includes(tool.sourceKind) ||
      registration.providerId !== liveResponsesProviderId ||
      registration.recipient !== liveResponsesRecipient ||
      registration.credentialEpoch !== selection.credentialEpoch ||
      registration.backendModel !== selection.nativeGrant.backendModel ||
      registration.grantID !== selection.nativeGrant.grantID ||
      registration.generation !== selection.nativeGrant.generation ||
      registration.policy !== selection.commonToolsPolicy ||
      !registration.tools.some(item => item.name === tool.id)
    )
      return { status: 'mismatch' as const };
    const state =
      await settingsConsentAuthority(liveResponsesSlot).reviewState();
    // A missing authority can also mean malformed Keychain data. Only an
    // explicit absence in the protected SQL review proves a missing receipt.
    if (
      !state ||
      !state.current() ||
      state.kind === 'suspended' ||
      state.kind === 'unset'
    )
      return { status: 'unavailable' as const };
    const current = () => !retired() && state.current();
    const check = async () => {
      // Revocation can rotate the generation. A tombstone for another
      // generation does not establish which earlier grant was revoked.
      if (state.generation !== registration.generation)
        return 'mismatch' as const;
      if (state.kind === 'revoked') return 'revoked' as const;
      const store = await settingsConsentRepository();
      if (!current()) return 'expired' as const;
      const receipt = await store.readReviewGrant(liveResponsesSlot, 'model');
      if (receipt.status === 'unset') return 'missing' as const;
      if (receipt.status !== 'present') return 'unavailable' as const;
      return permission(receipt.grant, read);
    };
    const status = await check();
    const stoppedAfterRead = retired();
    if (stoppedAfterRead) return { status: stoppedAfterRead };
    const available = await read.protectedDataAvailable();
    const stoppedAfterProtection = retired();
    if (stoppedAfterProtection) return { status: stoppedAfterProtection };
    if (!available) return { status: 'locked' as const };
    if (!state.current()) return { status: 'expired' as const };
    // The exact challenge owns this decision. It has no confirmed user input
    // in today's Live transport, so no denial can become a notice candidate.
    return { status, current, request } as const;
  } catch {
    return {
      status: signal.aborted
        ? ('cancelled' as const)
        : ('unavailable' as const),
    };
  }
}
