import {
  canReuseConsent,
  consentRevision,
} from '../../agent/execution/consentRevision';
import {
  canDiscloseSelectedFile,
  isExactSelectedFilePermission,
} from '../../agent/execution/selectedFileConsentScope';
import { SETTINGS_CONSENT_CATALOG_VERSION } from '../../agent/execution/settingsConsentCatalog';
import { parseSettingsConsentGrant } from '../../agent/execution/settingsConsentGrant';
import { settingsConsentRecipient } from '../../agent/execution/settingsConsentRecipient';
import { useSettingsConsentReadServices } from '../../agent/execution/SettingsConsentReadServices';
import type { ProviderSelectionOption, ProviderSelectionStore } from './types';

/** Read the exact active file grant when opening the Settings review, not when picking a model.
 * A different target never inherits a checked choice. Only a completed read may preselect it. */
export function useReadSavedSelectedFileConsent() {
  const services = useSettingsConsentReadServices();
  return async (
    option: ProviderSelectionOption,
    store: ProviderSelectionStore,
    signal: AbortSignal,
  ) => {
    const revision = consentRevision();
    const current = () =>
      !signal.aborted && canReuseConsent() && consentRevision() === revision;
    const recipient = settingsConsentRecipient(option.provider.id);
    if (!recipient || !canDiscloseSelectedFile(option) || !current())
      return null;
    const selected = {
      providerId: option.provider.id,
      modelId: option.modelId,
    };
    const prior = await store.load();
    if (!current()) return null;
    const off = { enabled: false, current, generation: undefined };
    if (
      prior?.providerId !== selected.providerId ||
      prior.modelId !== selected.modelId
    )
      return off;
    if (!services.resolveTarget) return null;
    const owner = await services.resolveTarget('conversation', 'model', {
      ...selected,
      recipient,
      selected,
      signal,
    });
    if (!current()) return null;
    if (!owner) return off;
    const owns = () => current() && owner.isCurrent();
    if (!owns()) return null;
    const grant = parseSettingsConsentGrant(
      await services.readGrant('conversation', 'model'),
    );
    if (!owns()) return null;
    const identity = owner.identity;
    if (
      !grant ||
      grant.catalogVersion !== SETTINGS_CONSENT_CATALOG_VERSION ||
      grant.identity.providerId !== identity.providerId ||
      grant.identity.modelId !== identity.modelId ||
      grant.identity.recipient !== identity.recipient ||
      grant.identity.authorityGeneration !== identity.authorityGeneration ||
      grant.identity.credentialEpoch !== identity.credentialEpoch
    )
      return off;
    return {
      enabled: grant.permissions.some(isExactSelectedFilePermission),
      current: owns,
      generation: identity.authorityGeneration,
    };
  };
}
