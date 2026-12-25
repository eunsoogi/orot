import { liveConversationSettingsPermissions } from '../agent/execution/conversationSettingsPermissions';
import type { SettingsConsentPermission } from '../agent/execution/settingsConsentGrant';

export const liveResponsesBackends = ['gpt-6-luna', 'gpt-6-sol'] as const;
export type LiveResponsesBackend = (typeof liveResponsesBackends)[number];
export function isLiveResponsesBackend(
  value: unknown,
): value is LiveResponsesBackend {
  return value === 'gpt-6-luna' || value === 'gpt-6-sol';
}
export const liveResponsesSlot = 'voice-responses';
export const liveResponsesProviderId = 'openai-live-responses';
export const liveResponsesRecipient = 'OpenAI Responses (Live)';
const contextPurpose = 'live_responses_context';
const contextPolicy = 'selected-live-responses-context-v1';

export const isLiveResponsesContextScope = (
  purpose: unknown,
  policy: unknown,
) => purpose === contextPurpose && policy === contextPolicy;

// The continuing grant never authorizes executing a tool or releasing exact output.
// The runtime separately checks the current tool owner, evidence and user approval.
export const liveResponsesPermissions: readonly SettingsConsentPermission[] = [
  {
    purpose: contextPurpose,
    policyVersion: contextPolicy,
    dataCategories: ['voice_conversation'],
    sourceKinds: [],
  },
  {
    purpose: 'live_responses_health_aggregate',
    policyVersion: 'selected-health-aggregate-result-v1',
    dataCategories: ['health_aggregate'],
    sourceKinds: ['personal_record'],
  },
];

export const liveResponsesAggregateV2Permissions: readonly SettingsConsentPermission[] =
  [
    liveResponsesPermissions[0]!,
    {
      purpose: 'live_responses_health_aggregate',
      policyVersion: 'selected-live-heart-rate-aggregate-v2',
      dataCategories: ['health_aggregate'],
      sourceKinds: ['personal_record'],
    },
  ];

// V3 contains the exact existing heart rule plus the closed local Conversation
// rows. Putting them in the same pair commit makes one disclosure one decision.
export const liveResponsesCommonToolsPermissions: readonly SettingsConsentPermission[] =
  [
    ...liveResponsesAggregateV2Permissions,
    ...liveConversationSettingsPermissions,
  ];

// V4 drops the heart-rate aggregate rule: the canonical health tool and the
// eight local reads are all closed record_conversation rows (#1131).
export const liveResponsesCommonToolsV4Permissions: readonly SettingsConsentPermission[] =
  [liveResponsesPermissions[0]!, ...liveConversationSettingsPermissions];

// Search destinations keep their own settings grants. This row only covers
// the result returned to the selected Live Responses model.
export const liveResponsesSearchResultPermission: SettingsConsentPermission = {
  purpose: 'record_conversation',
  policyVersion: 'live-search-results-v1',
  dataCategories: ['medical_literature', 'public_web_results'],
  sourceKinds: ['external_medical'],
};

export const liveResponsesCommonToolsV5Permissions: readonly SettingsConsentPermission[] =
  [
    ...liveResponsesCommonToolsV4Permissions,
    liveResponsesSearchResultPermission,
  ];

// Since V6 the agreement text also names appointments, visit records and
// answers received at a visit. This row marks the agreement to that text; the
// reads themselves stay under the record_conversation rows above.
export const liveResponsesVisitRecordsPermission: SettingsConsentPermission = {
  purpose: 'record_conversation',
  policyVersion: 'live-visit-records-v1',
  dataCategories: ['health_records'],
  sourceKinds: ['personal_record'],
};

/** The rows that newer agreements added, for the catalog of known rows. */
export const liveResponsesAddedPermissions = [
  liveResponsesSearchResultPermission,
  liveResponsesVisitRecordsPermission,
] as const;

export const liveResponsesCommonToolsV6Permissions: readonly SettingsConsentPermission[] =
  [
    ...liveResponsesCommonToolsV5Permissions,
    liveResponsesVisitRecordsPermission,
  ];

export const currentLiveConversationToolsVersion = 'v6';

/** Common Live tool policies, oldest first. Each newer one widens the last.
 * A stored older one is still recognised, so that the person can be asked
 * again, but no call sends anything under it. */
export const liveCommonPolicies = [
  'common-tools-v3',
  'common-tools-v4',
  'common-tools-v5',
  'common-tools-v6',
] as const;
export type LiveCommonPolicy = (typeof liveCommonPolicies)[number];

type Newest<T> = T extends readonly [...unknown[], infer Last] ? Last : never;
/** The newest, widest common Live policy. It follows `liveCommonPolicies`,
 * and the `satisfies` fails to compile until the current version matches. */
export const widestLiveCommonPolicy = liveCommonPolicies[
  liveCommonPolicies.length - 1
] as Newest<
  typeof liveCommonPolicies
> satisfies `common-tools-${typeof currentLiveConversationToolsVersion}`;

export function isLiveCommonPolicy(value: unknown): value is LiveCommonPolicy {
  return (liveCommonPolicies as readonly unknown[]).includes(value);
}

/** Policies whose grant covers the results of a public search. */
export const coversLiveSearchResults = (policy: LiveCommonPolicy) =>
  policy === 'common-tools-v5' || policy === 'common-tools-v6';

/** No older or partial receipt can authorize the shared catalog. */
export function liveResponsesPermissionVersion(
  permissions: readonly SettingsConsentPermission[],
) {
  const exact = JSON.stringify(permissions);
  if (exact === JSON.stringify(liveResponsesCommonToolsV6Permissions))
    return 'common-tools-v6';
  if (exact === JSON.stringify(liveResponsesCommonToolsV5Permissions))
    return 'common-tools-v5';
  if (exact === JSON.stringify(liveResponsesCommonToolsV4Permissions))
    return 'common-tools-v4';
  if (exact === JSON.stringify(liveResponsesCommonToolsPermissions))
    return 'common-tools-v3';
  if (exact === JSON.stringify(liveResponsesAggregateV2Permissions))
    return 'headless-v2';
  if (exact === JSON.stringify(liveResponsesPermissions))
    return 'interactive-v1';
}

/** Only these versions still carry the retired heart-rate aggregate rule. */
export const hasLiveAggregateRule = (
  version: ReturnType<typeof liveResponsesPermissionVersion>,
) => version === 'headless-v2' || version === 'common-tools-v3';
