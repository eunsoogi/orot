import type { OutboundProcessingRequest } from '@orot/agent-runtime';
import { createSettingsConsentAuthorization } from '../agent/execution/settingsConsentAuthorization';
import { productionSettingsConsentReadServices } from '../agent/execution/SettingsConsentReadServices';
import { SETTINGS_CONSENT_CATALOG_VERSION } from '../agent/execution/settingsConsentCatalog';
import {
  selectedFileConsentScope,
  selectedFileScopePayload,
} from '../agent/execution/selectedFileConsentScope';
import { operationRunId } from '../aiFeatures/integration/featureRunIdentity';
import type { SelectedAiResolution } from '../aiFeatures/integration/provider';
import type { ConversationSelectedFileDecision } from '../aiFeatures/integration/sendConversationSelectedFile';
import { t } from '../i18n';
import { confirmDialog } from '../ui/confirmDialog';
import { conversationDirectPhotoPorts } from './conversationDirectPhotoPorts';

const emptySourceKinds = Object.freeze({ sourceKinds: Object.freeze([]) });

/**
 * Verifies the durable Settings `conversation_selected_file` grant for the currently
 * selected recipient. Never reuses `conversation_direct_photo` or text-only grants.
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
  ) => {
    if (signal.aborted || !selected.remoteProcessing) return null;
    const request: OutboundProcessingRequest = Object.freeze({
      operationRunId: operationRunId(),
      providerId: selected.provider.id,
      modelId: selected.modelId,
      recipient: selected.recipient,
      remoteProcessing: true,
      consentScope: selectedFileConsentScope,
      allowedScope: emptySourceKinds,
      payload: selectedFileScopePayload,
      signal,
    });
    const authorized =
      (await consent.authorize(request)) === 'authorized' &&
      consent.isAuthorizationCurrent?.(request) === true;
    if (!authorized) return null;
    return {
      current: () => consent.isAuthorizationCurrent?.(request) === true,
      subscribe: (listener: () => void) =>
        consent.subscribeAuthorizationInvalidation!(request, listener),
    };
  };
}

export function confirmSelectedFileTransfer(
  decision: ConversationSelectedFileDecision,
  signal: AbortSignal,
): Promise<boolean> {
  return confirmDialog({
    title: t('ragConversation.file.consentTitle', {
      provider: decision.providerName,
    }),
    message: t('ragConversation.file.consentBody', {
      recipient: decision.recipient,
      model: decision.modelName,
    }),
    cancelLabel: t('ragConversation.photo.consentCancel'),
    confirmLabel: t('ragConversation.photo.consentApprove'),
    signal,
  });
}

export const conversationSelectedFilePorts = {
  authorization: () => conversationDirectPhotoPorts.authorization(),
  grant: createSelectedFileSettingsAuthorization(),
  confirm: confirmSelectedFileTransfer,
};
