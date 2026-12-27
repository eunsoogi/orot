import type { OutboundProcessingRequest } from '@orot/agent-runtime';
import { createSettingsConsentAuthorization } from '../agent/execution/settingsConsentAuthorization';
import { productionSettingsConsentReadServices } from '../agent/execution/SettingsConsentReadServices';
import { SETTINGS_CONSENT_CATALOG_VERSION } from '../agent/execution/settingsConsentCatalog';
import {
  selectedFileConsentScopes,
  selectedFileScopePayloads,
  selectedFileTransfer,
} from '../agent/execution/selectedFileConsentScope';
import { operationRunId } from '../aiFeatures/integration/featureRunIdentity';
import type { SelectedAiResolution } from '../aiFeatures/integration/provider';
import type { ConversationFileGrant } from './conversationFileTurnTypes';
import { conversationDirectPhotoPorts } from './conversationDirectPhotoPorts';

const emptySourceKinds = Object.freeze({ sourceKinds: Object.freeze([]) });

/**
 * Verifies the durable Settings `conversation_selected_file` grant for the currently
 * selected recipient and for what that model receives. This is the only
 * question a file needs; no send asks again. Never reuses `conversation_direct_photo` or text-only grants.
 */
export function createSelectedFileSettingsAuthorization(
  services = productionSettingsConsentReadServices,
) {
  const consent = createSettingsConsentAuthorization({
    ...services,
    catalogVersion: SETTINGS_CONSENT_CATALOG_VERSION,
  });
  return async (
    selected: Extract<SelectedAiResolution, { status: 'ready' }>,
    signal: AbortSignal,
  ): Promise<ConversationFileGrant | null> => {
    if (signal.aborted || !selected.remoteProcessing) return null;
    const transfer = selectedFileTransfer(selected);
    const request: OutboundProcessingRequest = Object.freeze({
      operationRunId: operationRunId(),
      providerId: selected.provider.id,
      modelId: selected.modelId,
      recipient: selected.recipient,
      remoteProcessing: true,
      consentScope: selectedFileConsentScopes[transfer],
      allowedScope: emptySourceKinds,
      payload: selectedFileScopePayloads[transfer],
      signal,
    });
    const authorized =
      (await consent.authorize(request)) === 'authorized' &&
      consent.isAuthorizationCurrent?.(request) === true;
    if (!authorized) return null;
    return {
      transfer,
      current: () => consent.isAuthorizationCurrent?.(request) === true,
      subscribe: (listener: () => void) =>
        consent.subscribeAuthorizationInvalidation!(request, listener),
    };
  };
}

export const conversationSelectedFilePorts = {
  authorization: () => conversationDirectPhotoPorts.authorization(),
  grant: createSelectedFileSettingsAuthorization(),
};
