import { t } from '../../i18n';
import type { DisclosureParagraph } from './settingsDisclosureSummary';

/** Both selected model routes reuse the Settings review, not an in-call prompt.
 * The disclosure names only the data groups this recipient can receive. */
export function conversationTransmissionCopy(
  scope: 'conversation' | 'live-local-tools',
) {
  const live = scope === 'live-local-tools';
  const paragraph: DisclosureParagraph = {
    kind: live ? 'call-tools' : 'conversation',
    text: t(
      live
        ? 'modelSettings.liveConversationToolsTransmission'
        : 'modelSettings.consentConversationData',
    ),
  };
  return {
    subtitle: t('medicalAppointments.inferenceDisclosure.title'),
    paragraph,
    notice: [
      t('modelSettings.consentContinuing'),
      ...(live ? [t('modelSettings.liveResponsesConsentNotice')] : []),
    ].join('\n'),
  };
}
