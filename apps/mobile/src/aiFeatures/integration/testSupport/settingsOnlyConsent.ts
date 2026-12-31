import type { OutboundProcessingRequest } from '@orot/agent-runtime';
import { markSettingsOnlyExecutionConsent } from '../../../agent/execution/settingsOnlyExecutionConsent';
import { conversationModelConsent } from '../../../agent/execution/testSupport/conversationModelConsent';

/** The app takes the consent only from Settings, which approve every request here. */
export function settingsOnlyConsent() {
  const consent = { authorize: async () => 'authorized' as const };
  markSettingsOnlyExecutionConsent(consent);
  return consent;
}

/** The decision of Settings about one request, from a port that has lost its mark. */
export const settingsApprove = (request: OutboundProcessingRequest) => {
  const { providerId, modelId, recipient } = request;
  return conversationModelConsent(
    { providerId, modelId },
    recipient,
    'saved-results',
  ).authorize(request);
};
