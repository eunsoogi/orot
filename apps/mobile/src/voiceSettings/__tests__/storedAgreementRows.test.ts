import {
  baseConversationPermissions,
  conversationSettingsPermissions,
} from '../../agent/execution/conversationSettingsPermissions';
import { SETTINGS_CONSENT_CATALOG_VERSION } from '../../agent/execution/settingsConsentCatalog';
import {
  currentLiveConversationToolsVersion,
  liveResponsesPermissionVersion,
} from '../liveResponsesSettingsIdentity';

// Written out on purpose: these are the rows people have already agreed to and
// that sit in their settings, so they must not follow a change of the catalog.
const record = ['health_records', 'reviewed_memory', 'conversation'];
const remote = ['medical_literature', 'public_web_results', 'photo_ocr'];
const kinds = ['personal_record', 'reviewed_memory'];

const storedMemoryRows = [
  ...['record_conversation', 'symptom_summary', 'disease_hypotheses'].flatMap(
    purpose => [
      {
        purpose,
        policyVersion: 'local-records-v1',
        dataCategories: [...record, ...remote],
        sourceKinds: [...kinds, 'external_medical'],
      },
      {
        purpose,
        policyVersion: 'local-artifacts-v1',
        dataCategories: [...record, ...remote, 'generated_artifacts'],
        sourceKinds: [...kinds, 'external_medical', 'generated_artifact'],
      },
    ],
  ),
  {
    purpose: 'visit_questions',
    policyVersion: 'local-records-v1',
    dataCategories: ['health_records', 'reviewed_memory', 'visit_title_time'],
    sourceKinds: kinds,
  },
  {
    purpose: 'visit_questions',
    policyVersion: 'local-artifacts-v1',
    dataCategories: [
      'health_records',
      'reviewed_memory',
      'visit_title_time',
      'generated_artifacts',
    ],
    sourceKinds: [...kinds, 'generated_artifact'],
  },
];

const storedVoiceAgreement = [
  {
    purpose: 'live_responses_context',
    policyVersion: 'selected-live-responses-context-v1',
    dataCategories: ['voice_conversation'],
    sourceKinds: [],
  },
  {
    purpose: 'record_conversation',
    policyVersion: 'local-records-v1',
    dataCategories: record,
    sourceKinds: kinds,
  },
  {
    purpose: 'record_conversation',
    policyVersion: 'local-artifacts-v1',
    dataCategories: [...record, 'generated_artifacts'],
    sourceKinds: [...kinds, 'generated_artifact'],
  },
  {
    purpose: 'record_conversation',
    policyVersion: 'live-search-results-v1',
    dataCategories: ['medical_literature', 'public_web_results'],
    sourceKinds: ['external_medical'],
  },
];

test('the agreement rows that name reviewed memories are the stored ones', () => {
  expect(
    baseConversationPermissions.filter(row =>
      row.dataCategories.includes('reviewed_memory'),
    ),
  ).toEqual(storedMemoryRows);
  // No catalog row names statements until an agreement covers them.
  expect(JSON.stringify(conversationSettingsPermissions)).not.toContain(
    'statement',
  );
});

test('agreements stay in the present catalog version', () => {
  // A new version would ask everyone to agree again.
  expect(SETTINGS_CONSENT_CATALOG_VERSION).toBe('model-settings-v1');
});

test('a stored voice agreement of the present version is still recognised', () => {
  expect(currentLiveConversationToolsVersion).toBe('v5');
  expect(liveResponsesPermissionVersion(storedVoiceAgreement)).toBe(
    'common-tools-v5',
  );
});
