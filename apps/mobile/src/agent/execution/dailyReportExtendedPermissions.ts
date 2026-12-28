import type { SettingsConsentPermission } from './settingsConsentGrant';
import { settingsPermissionKey } from './settingsConsentKeys';

const permission = (
  purpose: string,
  policyVersion: string,
  dataCategories: readonly string[],
  sourceKinds: readonly string[],
): SettingsConsentPermission => ({
  purpose,
  policyVersion,
  dataCategories,
  sourceKinds,
});

/** Categories and source kinds for the wider Daily Summary policy (v3):
 * health records plus reviewed memories, generated artifacts (saved summaries,
 * conversation answers, saved research), prior conversation content, and text
 * read from imported medical documents. */
export const DAILY_REPORT_EXTENDED_CATEGORIES = [
  'health_records',
  'reviewed_memory',
  'generated_artifacts',
  'conversation',
  'imported_document_text',
] as const;

export const DAILY_REPORT_EXTENDED_SOURCE_KINDS = [
  'personal_record',
  'reviewed_memory',
  'generated_artifact',
] as const;

export const dailyReportExtendedBasePermissions: readonly SettingsConsentPermission[] =
  [
    permission(
      'daily_report',
      'daily-report-analysis-v3',
      DAILY_REPORT_EXTENDED_CATEGORIES,
      DAILY_REPORT_EXTENDED_SOURCE_KINDS,
    ),
    permission(
      'daily_report',
      'daily-report-calendar-analysis-v3',
      [...DAILY_REPORT_EXTENDED_CATEGORIES, 'calendar_plans'],
      DAILY_REPORT_EXTENDED_SOURCE_KINDS,
    ),
  ];

export const dailyReportExtendedMealPermissions: readonly SettingsConsentPermission[] =
  [
    permission(
      'daily_report',
      'daily-report-meals-analysis-v3',
      [...DAILY_REPORT_EXTENDED_CATEGORIES, 'meal_records'],
      DAILY_REPORT_EXTENDED_SOURCE_KINDS,
    ),
    permission(
      'daily_report',
      'daily-report-calendar-meals-analysis-v3',
      [...DAILY_REPORT_EXTENDED_CATEGORIES, 'calendar_plans', 'meal_records'],
      DAILY_REPORT_EXTENDED_SOURCE_KINDS,
    ),
  ];

/** Returns the new Daily Summary v3 rows to append to an older grant, keeping
 * all existing rows unchanged. Includes v3 meal rows only when the grant
 * already covers meal records. */
export function dailyReportExtendedPermissionsToAppend(
  existing: readonly SettingsConsentPermission[],
): readonly SettingsConsentPermission[] {
  const keys = new Set(existing.map(settingsPermissionKey));
  const hasMeals = existing.some(
    row =>
      row.purpose === 'daily_report' &&
      row.dataCategories.includes('meal_records'),
  );
  const candidates = [
    ...dailyReportExtendedBasePermissions,
    ...(hasMeals ? dailyReportExtendedMealPermissions : []),
  ];
  return candidates
    .filter(row => !keys.has(settingsPermissionKey(row)))
    .map(row => ({
      ...row,
      dataCategories: [...row.dataCategories],
      sourceKinds: [...row.sourceKinds],
    }));
}

/** True when a saved grant already covers the v3 Daily Summary base scope. */
export function grantCoversExtendedDailySummary(
  permissions: readonly SettingsConsentPermission[],
): boolean {
  const keys = new Set(permissions.map(settingsPermissionKey));
  return dailyReportExtendedBasePermissions.every(row =>
    keys.has(settingsPermissionKey(row)),
  );
}

/** True when a saved grant holds the older v2 Daily Summary scope. */
export function grantCoversLegacyDailySummary(
  permissions: readonly SettingsConsentPermission[],
): boolean {
  return permissions.some(
    row =>
      row.purpose === 'daily_report' &&
      row.policyVersion === 'daily-report-analysis-v2' &&
      row.dataCategories.includes('health_records') &&
      row.sourceKinds.includes('personal_record'),
  );
}
