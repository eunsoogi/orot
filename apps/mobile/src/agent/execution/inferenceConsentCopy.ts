import { apiKeyRecipientDisplayName } from '../../providers/apiKey/apiKeyProviderRegistry';
import type { OutboundProcessingRequest } from '@orot/agent-runtime';
import { t } from '../../i18n';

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
    return {
      subtitle: t('realtimeToolConsent.resultPurpose'),
      information: t('realtimeToolConsent.resultInformation'),
      publicSearch: false,
      recipient: request.recipient,
    };
  }
  const purpose = request.consentScope?.purpose;
  const key =
    purpose && Object.hasOwn(purposes, purpose)
      ? purposes[purpose as keyof typeof purposes]
      : undefined;
  const labels = request.consentScope?.dataCategories.map(category =>
    Object.hasOwn(categories, category)
      ? t(categories[category as keyof typeof categories])
      : t('medicalAppointments.inferenceDisclosure.records'),
  );
  return {
    subtitle: t(key ?? 'medicalAppointments.inferenceDisclosure.subtitle'),
    information: labels?.length
      ? [...new Set(labels)].join(', ')
      : t('medicalAppointments.inferenceDisclosure.records'),
    publicSearch: purpose === 'public_medical_search',
    recipient: recipientForDisplay(request),
  };
}
