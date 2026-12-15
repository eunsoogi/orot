import type { OutboundProcessingRequest } from '@orot/agent-runtime';
import { boundImageInputPort } from '@orot/model-runtime';
import { analysisInputOwner } from '../../aiFeatures/integration/analysisInputOwner';
import { resolveFeaturePhotoInput } from '../../aiFeatures/integration/featurePhotoInput';
import { operationRunId } from '../../aiFeatures/integration/featureRunIdentity';
import type { SelectedAiResolution } from '../../aiFeatures/integration/provider';
import { isOnDeviceAnalysisSelection } from './appDataModelAllowlist';
import {
  analysisPhotoUses,
  canDiscloseAnalysisPhoto,
  type AnalysisPhotoKind,
} from './analysisPhotoScope';
import { createSettingsConsentAuthorization } from './settingsConsentAuthorization';
import { SETTINGS_CONSENT_CATALOG_VERSION } from './settingsConsentCatalog';
import { settingsConsentRecipient } from './settingsConsentRecipient';
import { productionSettingsConsentReadServices } from './SettingsConsentReadServices';

export type PhotoSelection = Extract<SelectedAiResolution, { status: 'ready' }>;

/** Resolve the existing feature image port, never a general text model or a
 * fallback. A missing image permission is an omission, not a renewal action.
 * After admission the original witness stays live across every fresh check. */
export async function authorizeAnalysisPhotos(
  observed: PhotoSelection,
  kind: AnalysisPhotoKind,
  signal: AbortSignal,
  resolveImages?: () => Promise<PhotoSelection>,
) {
  const owner = analysisInputOwner(observed);
  const original = owner.selected;
  if (signal.aborted || !(await owner.confirm().catch(() => false)))
    return { status: 'unavailable' } as const;
  // A fast text selection may lack catalog image metadata. Only a routed
  // report with eligible attachments asks for the same pair's full selection.
  const selected =
    resolveImages &&
    original.remoteProcessing &&
    !canDiscloseAnalysisPhoto(original.option)
      ? await resolveImages().catch(() => null)
      : original;
  if (!selected) return { status: 'unavailable' } as const;
  const {
    provider,
    modelId,
    recipient,
    remoteProcessing,
    option,
    selection,
    onDeviceSelectionWitness: local,
  } = selected;
  const providerId = provider.id;
  const matches = () =>
    !signal.aborted &&
    owner.current() &&
    original.provider.id === providerId &&
    original.selection.providerId === providerId &&
    original.selection.modelId === modelId &&
    original.modelId === modelId &&
    original.recipient === recipient &&
    original.remoteProcessing === remoteProcessing &&
    original.option.provider === original.provider &&
    original.option.modelId === modelId &&
    (!original.option.recipient || original.option.recipient === recipient) &&
    original.option.availability.status === 'available' &&
    original.option.privacyBoundary === option.privacyBoundary &&
    selected.provider === provider &&
    provider.id === providerId &&
    selected.modelId === modelId &&
    selected.recipient === recipient &&
    settingsConsentRecipient(providerId) === recipient &&
    selected.remoteProcessing === remoteProcessing &&
    selected.selection === selection &&
    selection.providerId === providerId &&
    selection.modelId === modelId &&
    selected.option === option &&
    option.provider === provider &&
    option.modelId === modelId &&
    (!option.recipient || option.recipient === recipient) &&
    option.availability.status === 'available' &&
    option.privacyBoundary ===
      (remoteProcessing ? 'selected-context-remote' : 'on-device');
  if (!matches()) return { status: 'unavailable' } as const;
  const binding = boundImageInputPort(provider);
  const bound = () => !!binding && boundImageInputPort(provider) === binding;
  const port = await resolveFeaturePhotoInput(selected).catch(() => null);
  if (port?.status !== 'supported')
    return {
      status: port?.status === 'unsupported' ? 'unsupported' : 'unavailable',
    } as const;
  if (
    !matches() ||
    !bound() ||
    port.providerId !== providerId ||
    port.modelId !== modelId ||
    port.recipient !== recipient ||
    (port.destination ?? 'remote') !==
      (remoteProcessing ? 'remote' : 'on-device')
  )
    return { status: 'unavailable' } as const;
  if (!remoteProcessing) {
    const current = () =>
      matches() &&
      bound() &&
      isOnDeviceAnalysisSelection(selected) &&
      selected.onDeviceSelectionWitness === local &&
      local?.isCurrent() === true;
    if (!local || !current()) return { status: 'unavailable' } as const;
    return {
      status: 'ready' as const,
      port,
      current,
      recheck: async () =>
        current() && (await owner.confirm().catch(() => false)) && current(),
      subscribe: (stop: () => void) => local.subscribe(stop),
    };
  }
  if (!canDiscloseAnalysisPhoto(option))
    return { status: 'unsupported' } as const;
  const consent = createSettingsConsentAuthorization({
    ...productionSettingsConsentReadServices,
    catalogVersion: SETTINGS_CONSENT_CATALOG_VERSION,
  });
  const use = analysisPhotoUses[kind];
  const request = (): OutboundProcessingRequest =>
    Object.freeze({
      operationRunId: operationRunId(),
      providerId,
      modelId,
      recipient,
      remoteProcessing: true,
      signal,
      consentScope: use.scope,
      allowedScope: Object.freeze({ sourceKinds: Object.freeze([]) }),
      payload: use.payload,
    });
  const approved = async (check: OutboundProcessingRequest) =>
    (await consent.authorize(check)) === 'authorized' &&
    consent.isAuthorizationCurrent?.(check) === true;
  const initial = request();
  if (!(await approved(initial))) return { status: 'permission' } as const;
  // Do not replace the original witness when checking a new request. A fresh
  // grant issued after revocation cannot revive an in-progress generation.
  let latest = initial;
  const current = () =>
    matches() &&
    bound() &&
    canDiscloseAnalysisPhoto(option) &&
    consent.isAuthorizationCurrent?.(initial) === true &&
    consent.isAuthorizationCurrent?.(latest) === true;
  return {
    status: 'ready' as const,
    port,
    current,
    async recheck() {
      const next = request();
      if (
        !current() ||
        !(await owner.confirm().catch(() => false)) ||
        !(await approved(next)) ||
        !current()
      )
        return false;
      latest = next;
      return current();
    },
    subscribe: (stop: () => void) =>
      consent.subscribeAuthorizationInvalidation!(initial, stop),
  };
}
