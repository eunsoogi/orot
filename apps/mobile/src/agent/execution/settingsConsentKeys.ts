import type {
  SettingsConsentIdentity,
  SettingsConsentPermission,
} from './settingsConsentGrant';

/** Compare exact owners and permission rows across Settings review and read-only use. */
export const sameSettingsIdentity = (
  a: SettingsConsentIdentity,
  b: SettingsConsentIdentity,
) =>
  a.providerId === b.providerId &&
  a.modelId === b.modelId &&
  a.recipient === b.recipient &&
  a.authorityGeneration === b.authorityGeneration &&
  a.credentialEpoch === b.credentialEpoch;

export const settingsPermissionKey = (permission: SettingsConsentPermission) =>
  JSON.stringify([
    permission.purpose,
    permission.policyVersion,
    [...permission.dataCategories].sort(),
    [...permission.sourceKinds].sort(),
  ]);
