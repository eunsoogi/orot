import {
  OPENAI_RESPONSES_PROVIDER_ID,
  OPENAI_RESPONSES_RECIPIENT,
} from '../../providers/openAiResponses/openAiResponsesIdentity';
import {
  liveVoiceProviderId,
  liveVoiceRecipient,
} from './liveVoiceSettingsIdentity';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { APPLE_PCC_PROVIDER_ID } from '../../providers/selection/privateCloudCompute';
import { t } from '../../i18n';
import { apiKeyProviderDescriptor } from '../../providers/apiKey/apiKeyProviderRegistry';

/** Recipient names match outbound request builders; unknown providers cannot acquire a grant. */
export function settingsConsentRecipient(providerId: string): string | null {
  if (providerId === APPLE_PROVIDER_ID)
    return t('nextVisit.recipient.onDevice');
  if (providerId === APPLE_PCC_PROVIDER_ID) return t('provider.pcc.recipient');
  if (providerId.startsWith('chatgpt-plan:'))
    return t('nextVisit.recipient.chatgpt');
  if (
    providerId === OPENAI_RESPONSES_PROVIDER_ID ||
    providerId === 'openai-api-decisions'
  )
    return OPENAI_RESPONSES_RECIPIENT;
  if (providerId === 'openai-realtime') return 'OpenAI Realtime API';
  if (providerId === liveVoiceProviderId) return liveVoiceRecipient;
  // API-key vendors name their own receiving service from the shared registry.
  return apiKeyProviderDescriptor(providerId)?.recipient ?? null;
}
