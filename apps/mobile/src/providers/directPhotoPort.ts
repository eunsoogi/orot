import type { LanguageModelProvider } from '@orot/model-runtime';
import { chatGPTPlanDirectPhoto } from '@orot/provider-openai';
import { t } from '../i18n';
import { apiPhotoPort } from './apiKey/apiKeyMedia';

/** Resolve by instance, then bind the disclosed recipient to the sending port. */
export function directPhotoPort(provider: LanguageModelProvider) {
  const plan = chatGPTPlanDirectPhoto(provider);
  return plan
    ? { ...plan, recipient: t('nextVisit.recipient.chatgpt') }
    : apiPhotoPort(provider);
}
