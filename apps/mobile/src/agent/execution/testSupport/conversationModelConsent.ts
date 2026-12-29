import type { OutboundProcessingRequest } from '@orot/agent-runtime';
import { baseConversationPermissions } from '../conversationSettingsPermissions';
import { createSettingsConsentAuthorization } from '../settingsConsentAuthorization';
import { SETTINGS_CONSENT_CATALOG_VERSION } from '../settingsConsentCatalog';

/** The app's own Conversation permission check for one selected model. Only
 * the stored permission is synthetic; `records-only` is an older one that does
 * not cover saved AI results. */
export function conversationModelConsent(
  model: { readonly providerId: string; readonly modelId: string },
  recipient: string,
  initial: 'saved-results' | 'records-only' | 'nothing',
) {
  let covers = initial;
  const identity = {
    ...model,
    recipient,
    authorityGeneration: 'synthetic-generation',
    credentialEpoch: 'synthetic-epoch',
  };
  const port = createSettingsConsentAuthorization({
    catalogVersion: SETTINGS_CONSENT_CATALOG_VERSION,
    resolveOwner: async () => ({
      slot: 'conversation',
      domain: 'model',
      identity,
      isCurrent: () => true,
    }),
    readGrant: async () =>
      covers === 'nothing'
        ? null
        : {
            version: 1,
            catalogVersion: SETTINGS_CONSENT_CATALOG_VERSION,
            identity,
            permissions: baseConversationPermissions.filter(
              ({ policyVersion }) =>
                covers === 'saved-results' ||
                policyVersion !== 'local-artifacts-v1',
            ),
          },
  });
  const decide = port.authorize;
  const authorize = jest.fn(
    (request: OutboundProcessingRequest): ReturnType<typeof decide> =>
      decide(request),
  );
  /** The person turns the permission off in Settings. */
  const withdraw = () => {
    covers = 'nothing';
  };
  // The same object: a turn is told only about the decisions of its own port.
  return Object.assign(port, { authorize, withdraw });
}
