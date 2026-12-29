import { apiKeyRecipientDisplayName } from '../../providers/apiKey/apiKeyProviderRegistry';
import { t } from '../../i18n';
import { settingsConsentRecipient } from './settingsConsentRecipient';
import { conversationTransmissionCopy } from './conversationTransmissionDisclosure';
import { apiKeySelectionNotices } from '../../providers/apiKey/ApiKeyVendorNotices';
import type { ProviderSelectionOption } from '../../providers/selection/types';
import type { ReviewedModelInputs } from './settingsConsentCatalog';
import type { JointCalendarReview } from './prepareJointCalendarReview';
import type { MealPhotoReview } from '../../diet/mealPhotoSettingsConsent';
import {
  disclosedInformation,
  disclosedModelName,
  type DisclosureKind,
  type DisclosureParagraph,
  type SettingsDisclosureSummary,
} from './settingsDisclosureSummary';
import type { SettingsSearchChoices } from './settingsSearchGrants';
type Slot = 'conversation' | 'calendar';
/** Project only the external purposes offered by this exact settings choice. */
export function disclosureFor(
  slot: Slot,
  option: ProviderSelectionOption,
  search: SettingsSearchChoices | undefined,
  calendar: JointCalendarReview | undefined,
  photoDisclosed: boolean,
  { analysisPhotos, selectedFile }: ReviewedModelInputs = {},
  mealPhotos?: Pick<MealPhotoReview, 'paragraphs' | 'menu'> | null,
  /** What a consent stored for the same model does not name yet. */
  added?: readonly DisclosureKind[],
): SettingsDisclosureSummary | null {
  const remote = option.privacyBoundary === 'selected-context-remote';
  const recipient = remote
    ? settingsConsentRecipient(option.provider.id)
    : 'Europe PMC';
  if (!remote && !search?.medical) return null;
  if (!recipient) throw new Error('Unknown transmission recipient');
  const recipientLabel = apiKeyRecipientDisplayName(recipient);
  const displayTarget = {
    recipient: recipientLabel,
    model: option.displayName,
  };
  const copy: DisclosureParagraph[] = remote
    ? slot === 'calendar'
      ? [{ kind: 'calendar', text: t('modelSettings.consentCalendarData') }]
      : [
          conversationTransmissionCopy('conversation').paragraph,
          {
            kind: 'daily-summary',
            text: t('modelSettings.consentDailySummaryData', displayTarget),
          },
        ]
    : [];
  if (remote && slot === 'conversation')
    copy.push({
      kind: 'meal-records',
      text: [
        t(
          mealPhotos?.menu
            ? 'modelSettings.consentMealRecordsBesidePhotos'
            : 'modelSettings.consentMealRecords',
        ),
        t('modelSettings.consentMealRecordsSwitch'),
      ].join(' '),
    });
  if (analysisPhotos && slot === 'conversation' && remote)
    copy.push({
      kind: 'report-photos',
      text: t('modelSettings.consentAnalysisPhotos', displayTarget),
    });
  if (photoDisclosed)
    copy.push({
      kind: 'sent-photos',
      text: t('ragConversation.photo.imageSettingsConsent', displayTarget),
    });
  if (mealPhotos) copy.push(...mealPhotos.paragraphs);
  if (selectedFile)
    copy.push({
      kind: selectedFile === 'original' ? 'file' : 'file-text',
      text: t(
        selectedFile === 'original'
          ? 'ragConversation.file.settingsConsentDisclosure'
          : 'ragConversation.file.settingsConsentTextDisclosure',
        displayTarget,
      ),
    });
  const jointWeb = slot === 'conversation' && remote && search?.web;
  if (jointWeb) {
    copy.push({
      kind: 'web',
      text: t('modelSettings.consentJointWeb', { recipient: recipientLabel }),
    });
  }
  if (calendar)
    copy.push({
      kind: 'calendar',
      ...((calendar.calendarRecipient !== recipient ||
        calendar.calendarModel !== option.modelId) && {
        target: {
          recipient: apiKeyRecipientDisplayName(calendar.calendarRecipient),
          model: disclosedModelName(calendar.calendarModel),
        },
      }),
      text: t('modelSettings.consentJointCalendar', {
        recipient: apiKeyRecipientDisplayName(calendar.calendarRecipient),
        model: calendar.calendarModel,
      }),
    });
  if (search?.medical)
    copy.push({
      kind: 'medical',
      text: t('modelSettings.consentJointMedical'),
    });
  return {
    providerId: remote ? option.provider.id : 'europe-pmc',
    modelId: remote ? option.modelId : 'public-medical-search',
    recipient,
    ...(added?.length && { added }),
    subtitle: calendar
      ? t(
          jointWeb || search?.medical
            ? 'modelSettings.consentJointCalendarWebTitle'
            : 'modelSettings.consentJointCalendarTitle',
        )
      : remote && search?.medical
        ? t('modelSettings.consentJointConversationMedicalTitle')
        : jointWeb
          ? t('modelSettings.consentJointConversationWebTitle')
          : t('medicalAppointments.inferenceDisclosure.title'),
    ...disclosedInformation(copy),
    notice: conversationTransmissionCopy('conversation').notice,
    vendorNotices: Array.from(
      new Set([
        ...(remote ? apiKeySelectionNotices(option.provider.id) : []),
        ...(calendar?.calendarProviderId
          ? apiKeySelectionNotices(calendar.calendarProviderId)
          : []),
      ]),
    ),
  };
}
