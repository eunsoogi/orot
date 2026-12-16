import { createSettingsConsentAuthorization } from '../../../agent/execution/settingsConsentAuthorization';
import { markSettingsOnlyExecutionConsent } from '../../../agent/execution/settingsOnlyExecutionConsent';
import {
  publicSearchSettingsPermissions,
  SETTINGS_CONSENT_CATALOG_VERSION,
} from '../../../agent/execution/settingsConsentCatalog';
import { settingsConsentRecipient } from '../../../agent/execution/settingsConsentRecipient';
import { t } from '../../../i18n';

export type WebGrant =
  | 'current'
  | 'missing'
  | 'withdrawn'
  | 'wrong-recipient'
  | 'changed-recipient'
  | 'wrong-purpose';

/** Use the app's real Settings authorizer and a synthetic durable row. A
 * fixture's always-allow mock is not a current witness for Disease search. */
export function diseaseWebSettings(
  selected: { provider: { id: string }; modelId: string },
  grantState: WebGrant,
  allowMedical = false,
) {
  const recipient = settingsConsentRecipient(selected.provider.id);
  if (!recipient) throw Error('Synthetic selection has no public recipient.');
  const identity = {
    providerId: selected.provider.id,
    modelId: selected.modelId,
    recipient: t('externalMedicalEvidence.publicSearchRecipient', {
      recipient,
    }),
    authorityGeneration: 'synthetic-web-settings',
    credentialEpoch: 'synthetic-web-epoch',
  };
  const retired = new Set<string>();
  const owner = {
    slot: 'conversation' as const,
    domain: 'public-web' as const,
    identity,
    isCurrent: () => !retired.has('public-web'),
  };
  const medicalOwner = {
    ...owner,
    domain: 'medical-search' as const,
    isCurrent: () => !retired.has('medical-search'),
    identity: {
      ...identity,
      providerId: 'europe-pmc',
      modelId: 'public-medical-search',
      recipient: 'Europe PMC',
    },
  };
  let reads = 0;
  const readGrant = jest.fn(async (_slot: string, domain: string) => {
    if (retired.has(domain)) return null;
    if (domain === 'medical-search')
      return allowMedical
        ? {
            version: 1 as const,
            catalogVersion: SETTINGS_CONSENT_CATALOG_VERSION,
            identity: medicalOwner.identity,
            permissions: [publicSearchSettingsPermissions.medical],
          }
        : null;
    reads++;
    if (grantState === 'missing' || (grantState === 'withdrawn' && reads > 1))
      return null;
    return {
      version: 1 as const,
      catalogVersion: SETTINGS_CONSENT_CATALOG_VERSION,
      identity:
        grantState === 'wrong-recipient' ||
        (grantState === 'changed-recipient' && reads > 1)
          ? { ...identity, recipient: 'Other synthetic recipient' }
          : identity,
      permissions:
        grantState === 'wrong-purpose'
          ? []
          : [publicSearchSettingsPermissions.web],
    };
  });
  const port = createSettingsConsentAuthorization({
    catalogVersion: SETTINGS_CONSENT_CATALOG_VERSION,
    resolveOwner: async request =>
      request.consentScope?.purpose === 'public_web_search'
        ? owner
        : allowMedical &&
            request.consentScope?.purpose === 'public_medical_search'
          ? medicalOwner
          : null,
    readGrant,
  });
  markSettingsOnlyExecutionConsent(port);
  const authorize = jest.spyOn(port, 'authorize');
  return {
    port,
    authorize,
    readGrant,
    identity,
    retire: (domain: string) => retired.add(domain),
    restore: (domain: string) => retired.delete(domain),
  };
}
