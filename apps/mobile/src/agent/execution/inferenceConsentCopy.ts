import { apiKeyRecipientDisplayName } from '../../providers/apiKey/apiKeyProviderRegistry';
import type { OutboundProcessingRequest } from '@orot/agent-runtime';
import { t } from '../../i18n';
import {
  disclosureGroupIds,
  disclosureGroupTitle,
  type DisclosureGroup,
  type DisclosureGroupId,
} from './disclosureGroups';

const purposes = {
  calendar_classification:
    'medicalAppointments.inferenceDisclosure.forCalendar',
  symptom_summary: 'medicalAppointments.inferenceDisclosure.forSummary',
  disease_hypotheses: 'medicalAppointments.inferenceDisclosure.forHypotheses',
  record_conversation:
    'medicalAppointments.inferenceDisclosure.forConversation',
  visit_questions: 'medicalAppointments.inferenceDisclosure.forVisit',
  public_medical_search: 'medicalAppointments.inferenceDisclosure.forSearch',
  public_web_search: 'medicalAppointments.inferenceDisclosure.forWebSearch',
} as const;
const categories = {
  calendar_title_time: 'medicalAppointments.inferenceDisclosure.calendar',
  health_records: 'medicalAppointments.inferenceDisclosure.healthRecords',
  meal_records: 'medicalAppointments.inferenceDisclosure.mealRecords',
  reviewed_memory: 'medicalAppointments.inferenceDisclosure.memory',
  conversation: 'medicalAppointments.inferenceDisclosure.conversation',
  generated_artifacts:
    'medicalAppointments.inferenceDisclosure.generatedArtifacts',
  visit_title_time: 'medicalAppointments.inferenceDisclosure.visit',
  medical_literature: 'medicalAppointments.inferenceDisclosure.literature',
  medical_search_terms: 'medicalAppointments.inferenceDisclosure.searchTerms',
  public_web_search_terms:
    'medicalAppointments.inferenceDisclosure.webSearchTerms',
  public_web_results: 'medicalAppointments.inferenceDisclosure.webResults',
} as const;

/** Categories without an entry belong to the conversation and records row. */
const categoryGroups: Partial<Record<string, DisclosureGroupId>> = {
  calendar_title_time: 'calendar',
  meal_records: 'meals',
  medical_literature: 'search',
  medical_search_terms: 'search',
  public_web_search_terms: 'search',
  public_web_results: 'search',
};

/** One row for each group of a request. Its line already lists everything the consent
 * names, and the exact content opens in the preview, so a row has nothing to open. */
function requestGroups(
  items: readonly { readonly category: string; readonly label: string }[],
): readonly DisclosureGroup[] {
  return disclosureGroupIds.flatMap(id => {
    const labels = items
      .filter(
        ({ category }) =>
          ((Object.hasOwn(categoryGroups, category)
            ? categoryGroups[category]
            : undefined) ?? 'conversation') === id,
      )
      .map(({ label }) => label);
    return labels.length
      ? [
          {
            id,
            title: disclosureGroupTitle(id),
            line: [...new Set(labels)].join(', '),
            texts: [],
          },
        ]
      : [];
  });
}

function recipientForDisplay(request: OutboundProcessingRequest): string {
  if (request.consentScope?.purpose !== 'public_web_search')
    return apiKeyRecipientDisplayName(request.recipient);
  // Consent receipts keep their exact recipient; remove only the app's public-search suffix
  // at the final display boundary, not punctuation supplied by the recipient's name.
  const suffix = t('externalMedicalEvidence.publicSearchRecipient', {
    recipient: '',
  });
  if (!suffix || !request.recipient.endsWith(suffix))
    return apiKeyRecipientDisplayName(request.recipient);
  return t('externalMedicalEvidence.publicSearchRecipientDisplay', {
    recipient: apiKeyRecipientDisplayName(
      request.recipient.slice(0, -suffix.length),
    ),
  });
}

/** Explain the durable permission boundary, while the expandable preview still shows this exact request. */
export function inferenceConsentCopy(request: OutboundProcessingRequest) {
  if (request.providerId === 'openai-realtime' && !request.consentScope) {
    const information = t('realtimeToolConsent.resultInformation');
    return {
      subtitle: t('realtimeToolConsent.resultPurpose'),
      information,
      groups: requestGroups([{ category: 'conversation', label: information }]),
      publicSearch: false,
      recipient: request.recipient,
    };
  }
  const purpose = request.consentScope?.purpose;
  const key =
    purpose && Object.hasOwn(purposes, purpose)
      ? purposes[purpose as keyof typeof purposes]
      : undefined;
  const named = (request.consentScope?.dataCategories ?? []).map(category => ({
    category,
    label: Object.hasOwn(categories, category)
      ? t(categories[category as keyof typeof categories])
      : t('medicalAppointments.inferenceDisclosure.records'),
  }));
  const items = named.length
    ? named
    : [
        {
          category: 'conversation',
          label: t('medicalAppointments.inferenceDisclosure.records'),
        },
      ];
  return {
    subtitle: t(key ?? 'medicalAppointments.inferenceDisclosure.subtitle'),
    information: [...new Set(items.map(({ label }) => label))].join(', '),
    groups: requestGroups(items),
    publicSearch: purpose === 'public_medical_search',
    recipient: recipientForDisplay(request),
  };
}
