import { t } from '../../i18n';

export function visitQuestionProviderUnavailable(message?: string) {
  return {
    status: 'provider_unavailable',
    message: message ?? t('visitQuestions.workflow.providerUnavailable'),
  } as const;
}

export function visitQuestionRecipientRequired() {
  return {
    status: 'consent_required',
    message: t('visitQuestions.workflow.consent.accountRequired'),
  } as const;
}
