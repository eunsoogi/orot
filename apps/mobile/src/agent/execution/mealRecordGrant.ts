import type { ProviderSelection } from '../../providers/selection/types';
import { canReuseConsent, consentRevision } from './consentRevision';
import {
  grantCoversExtendedDailySummary,
  mealRecordPermissions,
} from './conversationSettingsPermissions';
import type { DisclosureKind } from './settingsDisclosureSummary';
import {
  isCatalogDomainPermission,
  SETTINGS_CONSENT_CATALOG_VERSION,
} from './settingsConsentCatalog';
import {
  parseSettingsConsentGrant,
  sameSettingsIdentity,
  settingsPermissionKey,
} from './settingsConsentGrant';
import type { SettingsConsentReadServices } from './SettingsConsentReadServices';
import { settingsConsentRecipient } from './settingsConsentRecipient';

/** Read the parts of the current model owner's grant that an earlier consent can
 * lack: the menu permissions and the wider Daily Summary. This never
 * approves an outbound payload. Dispatch still needs the exact request and
 * live Settings authorization, including the chosen meal policy version. */
export async function readMealRecordGrant(
  services: SettingsConsentReadServices,
  selected: ProviderSelection,
  signal: AbortSignal,
) {
  const { providerId, modelId } = selected;
  const recipient = settingsConsentRecipient(providerId);
  const revision = consentRevision();
  const current = () =>
    !signal.aborted && canReuseConsent() && consentRevision() === revision;
  if (!current() || !recipient || !services.resolveTarget) return null;
  try {
    const owner = await services.resolveTarget('conversation', 'model', {
      providerId,
      modelId,
      recipient,
      signal,
      selected,
    });
    if (
      !owner ||
      owner.slot !== 'conversation' ||
      owner.domain !== 'model' ||
      owner.identity.providerId !== providerId ||
      owner.identity.modelId !== modelId ||
      owner.identity.recipient !== recipient ||
      !current() ||
      !owner.isCurrent()
    )
      return null;
    const identity = { ...owner.identity };
    const grant = parseSettingsConsentGrant(
      await services.readGrant('conversation', 'model'),
    );
    const isCurrent = () =>
      current() &&
      owner.isCurrent() &&
      sameSettingsIdentity(identity, owner.identity);
    if (
      !grant ||
      !isCurrent() ||
      grant.catalogVersion !== SETTINGS_CONSENT_CATALOG_VERSION ||
      !sameSettingsIdentity(grant.identity, identity) ||
      !grant.permissions.every(row =>
        isCatalogDomainPermission('conversation', 'model', row, providerId),
      )
    )
      return null;
    const saved = new Set(grant.permissions.map(settingsPermissionKey));
    const permissions = mealRecordPermissions.filter(row =>
      saved.has(settingsPermissionKey(row)),
    );
    return {
      recipient,
      isCurrent,
      permissions,
      /** What the next consent names in addition to this one. */
      lacks: [
        ...(grantCoversExtendedDailySummary(grant.permissions)
          ? []
          : ['daily-summary' as const]),
        ...(permissions.length < mealRecordPermissions.length
          ? ['meal-records' as const]
          : []),
      ] satisfies DisclosureKind[],
    };
  } catch {
    // A missing or unreadable optional receipt cannot block the original feature.
    return null;
  }
}
