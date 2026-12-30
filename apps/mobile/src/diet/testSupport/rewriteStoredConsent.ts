import type { SettingsConsentPermission } from '../../agent/execution/settingsConsentGrant';
import type { createSettingsConsentStorage } from '../../storage/settingsConsentStorage';

type Permissions = readonly SettingsConsentPermission[];

/** Rewrites only the rows of the stored Conversation consent, as an earlier version of
 * the app left it, without the model settings save around it. Returns the rows it had. */
export async function rewriteStoredConsent(
  grants: Pick<
    ReturnType<typeof createSettingsConsentStorage>,
    'read' | 'stage' | 'activate'
  >,
  permissions: (saved: Permissions) => Permissions,
) {
  const grant = (await grants.read('conversation', 'model'))!;
  const token = `${permissions.name}${'g'.repeat(32)}`.slice(0, 32);
  await grants.stage('conversation', token, {
    ...grant,
    permissions: [...permissions(grant.permissions)],
  });
  await grants.activate('conversation', token, () => true);
  return grant.permissions;
}

/** The rows of a consent given before the Daily Summary could use more material. */
export const olderDailyRows = (saved: Permissions) =>
  saved.filter(
    row => row.purpose !== 'daily_report' || row.policyVersion.endsWith('-v2'),
  );
export const withoutMeals = (saved: Permissions) =>
  saved.filter(row => !row.dataCategories.includes('meal_records'));
