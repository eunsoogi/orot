import type { OutboundProcessingRequest } from '@orot/agent-runtime';
import { conversationModelConsent } from '../../../agent/execution/testSupport/conversationModelConsent';

/** The decision of Settings about one request, from a port that has lost its mark. */
export const settingsApprove = (request: OutboundProcessingRequest) => {
  const { providerId, modelId, recipient } = request;
  return conversationModelConsent(
    { providerId, modelId },
    recipient,
    'saved-results',
  ).authorize(request);
};
