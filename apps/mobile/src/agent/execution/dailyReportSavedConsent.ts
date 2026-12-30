import { stableJson } from '../../aiFeatures/integration/evidenceUtils';
import {
  analysisPhotoUses,
  isExactAnalysisPhotoPermission,
} from './analysisPhotoScope';
import {
  grantCoversExtendedDailySummary,
  grantCoversLegacyDailySummary,
} from './dailyReportExtendedPermissions';
import {
  parseSettingsConsentGrant,
  type SettingsConsentIdentity,
} from './settingsConsentGrant';
import {
  isCatalogDomainPermission,
  SETTINGS_CONSENT_CATALOG_VERSION,
} from './settingsConsentCatalog';

/** The parts of a saved grant that a Daily Summary can need, or null when it
 * covers none. Rows of other features leave no trace here. */
export function savedReportConsent(
  stored: unknown,
  identity: SettingsConsentIdentity,
) {
  const grant = parseSettingsConsentGrant(stored);
  if (
    !grant ||
    grant.catalogVersion !== SETTINGS_CONSENT_CATALOG_VERSION ||
    stableJson(grant.identity) !== stableJson(identity) ||
    !grant.permissions.every(permission =>
      isCatalogDomainPermission(
        'conversation',
        'model',
        permission,
        identity.providerId,
      ),
    )
  )
    return null;
  const extended = grantCoversExtendedDailySummary(grant.permissions);
  if (!extended && !grantCoversLegacyDailySummary(grant.permissions))
    return null;
  return {
    identity: stableJson([identity, { extended }, grant.catalogVersion]),
    // A report with system calendar events never pauses, so its rows do not count.
    coversMeals: grant.permissions.some(
      row =>
        row.purpose === 'daily_report' &&
        row.dataCategories.includes('meal_records') &&
        !row.dataCategories.includes('calendar_plans'),
    ),
    coversPhotos: grant.permissions.some(
      row =>
        row.purpose === analysisPhotoUses.daily_report.scope.purpose &&
        isExactAnalysisPhotoPermission(row),
    ),
  };
}

/** What a report used beyond its records. */
export interface DailyReportGrantUses {
  readonly meals: boolean;
  readonly photos: boolean;
}
export interface DailyReportSettings {
  readonly identity: string;
  /** What the stored grant and the meal record switch let out. Absent when nothing
   * leaves the device. */
  readonly coversMeals?: boolean;
  readonly coversPhotos?: boolean;
}
/** Whether later settings still hold what the report used. */
export const sameDailyReportSettings = (
  paused: DailyReportSettings,
  later: DailyReportSettings | null,
  uses: DailyReportGrantUses,
) =>
  later?.identity === paused.identity &&
  (!uses.meals || later.coversMeals === paused.coversMeals) &&
  (!uses.photos || later.coversPhotos === paused.coversPhotos);
