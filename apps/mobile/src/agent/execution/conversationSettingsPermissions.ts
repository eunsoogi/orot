import type { SettingsConsentPermission } from './settingsConsentGrant';
import { settingsPermissionKey } from './settingsConsentKeys';
import { dailyReportExtendedBasePermissions } from './dailyReportExtendedPermissions';
export {
  DAILY_REPORT_EXTENDED_CATEGORIES,
  DAILY_REPORT_EXTENDED_SOURCE_KINDS,
  dailyReportExtendedBasePermissions,
  dailyReportExtendedMealPermissions,
  dailyReportExtendedPermissionsToAppend,
  grantCoversExtendedDailySummary,
  grantCoversLegacyDailySummary,
} from './dailyReportExtendedPermissions';

/** The ordinary Conversation transmission catalog. Voice derives a closed subset
 * of the same operation rows, without adopting the text recipient or its grant. */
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

const evidenceCategories = [
  'health_records',
  'reviewed_memory',
  'conversation',
  'medical_literature',
  'public_web_results',
  'photo_ocr',
];
const evidenceKinds = [
  'personal_record',
  'reviewed_memory',
  'external_medical',
];
export const baseConversationPermissions: readonly SettingsConsentPermission[] =
  [
    ...['record_conversation', 'symptom_summary', 'disease_hypotheses'].flatMap(
      purpose => [
        permission(
          purpose,
          'local-records-v1',
          evidenceCategories,
          evidenceKinds,
        ),
        permission(
          purpose,
          'local-artifacts-v1',
          [...evidenceCategories, 'generated_artifacts'],
          [...evidenceKinds, 'generated_artifact'],
        ),
      ],
    ),
    permission(
      'visit_questions',
      'local-records-v1',
      ['health_records', 'reviewed_memory', 'visit_title_time'],
      ['personal_record', 'reviewed_memory'],
    ),
    permission(
      'visit_questions',
      'local-artifacts-v1',
      [
        'health_records',
        'reviewed_memory',
        'visit_title_time',
        'generated_artifacts',
      ],
      ['personal_record', 'reviewed_memory', 'generated_artifact'],
    ),
    permission(
      'daily_report',
      'daily-report-analysis-v2',
      ['health_records'],
      ['personal_record'],
    ),
    permission(
      'daily_report',
      'daily-report-calendar-analysis-v2',
      ['health_records', 'calendar_plans'],
      ['personal_record'],
    ),
    ...dailyReportExtendedBasePermissions,
    permission(
      'encounter_transcript_review',
      'single-recording-v1',
      ['selected_recording_transcript'],
      ['personal_record'],
    ),
    permission(
      'visit_recap',
      'transcript-recap-v1',
      ['selected_recording_transcript', 'prepared_visit_questions'],
      ['personal_record'],
    ),
  ];

// Only these scopes may opt into menu text. In particular, a future
// Conversation purpose must not inherit meals, and an older grant keeps every
// original policy version and category exactly as saved.
const mealPolicies = [
  [
    'daily_report',
    'daily-report-analysis-v2',
    'daily-report-meals-analysis-v2',
  ],
  [
    'daily_report',
    'daily-report-calendar-analysis-v2',
    'daily-report-calendar-meals-analysis-v2',
  ],
  [
    'daily_report',
    'daily-report-analysis-v3',
    'daily-report-meals-analysis-v3',
  ],
  [
    'daily_report',
    'daily-report-calendar-analysis-v3',
    'daily-report-calendar-meals-analysis-v3',
  ],
  ['visit_questions', 'local-records-v1', 'local-records-meals-v1'],
  ['visit_questions', 'local-artifacts-v1', 'local-artifacts-meals-v1'],
] as const;

export const mealRecordPermissions = mealPolicies.map(
  ([purpose, baseVersion, version]) => {
    const base = baseConversationPermissions.find(
      row => row.purpose === purpose && row.policyVersion === baseVersion,
    )!;
    return permission(
      purpose,
      version,
      [...base.dataCategories, 'meal_records'],
      base.sourceKinds,
    );
  },
);

/** Add only the meal category to the exact original feature scope. */
export function mealRecordPermissionFor(
  scope: Omit<SettingsConsentPermission, 'sourceKinds'>,
) {
  const index = mealPolicies.findIndex(
    ([purpose, base]) =>
      purpose === scope.purpose && base === scope.policyVersion,
  );
  const row = mealRecordPermissions[index];
  if (
    !row ||
    scope.dataCategories.length !== row.dataCategories.length - 1 ||
    !row.dataCategories.every(
      category =>
        category === 'meal_records' || scope.dataCategories.includes(category),
    )
  )
    return undefined;
  return row;
}

/** A request that sends meal text moves to the exact meal row of its scope. */
export function withMealRecordScope(
  base: Omit<SettingsConsentPermission, 'sourceKinds'>,
  includesMeals: boolean,
) {
  if (!includesMeals) return base;
  const meal = mealRecordPermissionFor(base);
  if (!meal) throw new Error('Unknown meal scope.');
  return {
    purpose: meal.purpose,
    dataCategories: [...meal.dataCategories],
    policyVersion: meal.policyVersion,
  };
}

/** All known rows bound local tool eligibility. Saving a grant separately
 * requires the explicit model-settings choices for the current recipient. */
/** Exact meal row check; undefined when the purpose and version name no meal row. */
export function exactMealRecordPermission(value: SettingsConsentPermission) {
  const meal = mealRecordPermissions.find(
    row =>
      row.purpose === value.purpose &&
      row.policyVersion === value.policyVersion,
  );
  return meal && settingsPermissionKey(meal) === settingsPermissionKey(value);
}

export const conversationSettingsPermissions = [
  ...baseConversationPermissions,
  ...mealRecordPermissions,
];

// An allowlist keeps future text categories from silently widening Live.
export const liveConversationSettingsPermissions =
  conversationSettingsPermissions
    .filter(row => row.purpose === 'record_conversation')
    .map(row => ({
      ...row,
      dataCategories: row.dataCategories.filter(category =>
        [
          'health_records',
          'reviewed_memory',
          'conversation',
          'generated_artifacts',
        ].includes(category),
      ),
      sourceKinds: row.sourceKinds.filter(kind =>
        ['personal_record', 'reviewed_memory', 'generated_artifact'].includes(
          kind,
        ),
      ),
    }));
