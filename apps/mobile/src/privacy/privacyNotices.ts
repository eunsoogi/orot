import { overseasTransferNoticeKo } from '../i18n/overseasTransferNoticeKo';
import { privacyPolicyNoticeKo } from '../i18n/privacyPolicyNoticeKo';
import type { PrivacyNoticeDocumentContent } from '../i18n/privacyNoticeTypes';
import { apiKeyNoticeNames } from '../providers/apiKey/apiKeyNoticeNames';

function fill(text: string): string {
  return text.replace(/\{(\w+)\}/gu, (_match, name: string) => {
    const value = apiKeyNoticeNames[name as keyof typeof apiKeyNoticeNames];
    if (!value) throw new Error('Unknown privacy notice name');
    return value;
  });
}

/** Only item texts name services, so only they carry placeholders. */
function named(
  document: PrivacyNoticeDocumentContent,
): PrivacyNoticeDocumentContent {
  return {
    ...document,
    sections: document.sections.map(section => ({
      ...section,
      items: section.items?.map(item => ({
        ...item,
        title: fill(item.title),
        summary: fill(item.summary),
        detail: item.detail && fill(item.detail),
      })),
    })),
  };
}

export const privacyPolicyNotice = named(privacyPolicyNoticeKo);
export const overseasTransferNotice = named(overseasTransferNoticeKo);
