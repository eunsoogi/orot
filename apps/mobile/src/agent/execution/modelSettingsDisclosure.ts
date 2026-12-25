import { apiKeyRecipientDisplayName } from '../../providers/apiKey/apiKeyProviderRegistry';
import { t } from '../../i18n';
import { settingsConsentRecipient } from './settingsConsentRecipient';
import { conversationTransmissionCopy } from './conversationTransmissionDisclosure';
import { apiKeySelectionNotices } from '../../providers/apiKey/ApiKeyVendorNotices';
import type { ProviderSelectionOption } from '../../providers/selection/types';
import type { ReviewedModelInputs } from './settingsConsentCatalog';
import type { JointCalendarReview } from './prepareJointCalendarReview';
import type { MealPhotoReview } from '../../diet/mealPhotoSettingsConsent';
import type { SettingsDisclosureSummary } from './settingsDisclosureSummary';
import type { SettingsSearchChoices } from './settingsSearchGrants';
type Slot = 'conversation' | 'calendar';
/** Project only the external purposes offered by this exact settings choice. */
export function disclosureFor(
  slot: Slot,
  option: ProviderSelectionOption,
  search: SettingsSearchChoices | undefined,
  calendar: JointCalendarReview | undefined,
  photoDisclosed: boolean,
  { mealRecords, analysisPhotos, selectedFile }: ReviewedModelInputs = {},
  mealPhotos?: Pick<MealPhotoReview, 'information' | 'menu'> | null,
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
  const copy = remote
    ? [
        slot === 'calendar'
          ? t('modelSettings.consentCalendarData')
          : conversationTransmissionCopy('conversation').information,
      ]
    : [];
  if (remote && slot === 'conversation' && mealRecords)
    copy.push(
      t(
        mealPhotos?.menu
          ? 'modelSettings.consentMealRecordsBesidePhotos'
          : 'modelSettings.consentMealRecords',
      ),
    );
  if (analysisPhotos && slot === 'conversation' && remote)
    copy.push(t('modelSettings.consentAnalysisPhotos', displayTarget));
  if (photoDisclosed)
    copy.push(t('ragConversation.photo.imageSettingsConsent', displayTarget));
  if (mealPhotos) copy.push(...mealPhotos.information);
  if (selectedFile)
    copy.push(
      t(
        selectedFile === 'original'
          ? 'ragConversation.file.settingsConsentDisclosure'
          : 'ragConversation.file.settingsConsentTextDisclosure',
        displayTarget,
      ),
    );
  const jointWeb = slot === 'conversation' && remote && search?.web;
  if (jointWeb) {
    copy.push(
      t('modelSettings.consentJointWeb', { recipient: recipientLabel }),
    );
  }
  if (calendar)
    copy.push(
      t('modelSettings.consentJointCalendar', {
        recipient: apiKeyRecipientDisplayName(calendar.calendarRecipient),
        model: calendar.calendarModel,
      }),
    );
  if (search?.medical) copy.push(t('modelSettings.consentJointMedical'));
  return {
    providerId: remote ? option.provider.id : 'europe-pmc',
    modelId: remote ? option.modelId : 'public-medical-search',
    recipient,
    subtitle: calendar
      ? t(
          jointWeb || search?.medical
            ? 'modelSettings.consentJointCalendarWebTitle'
            : 'modelSettings.consentJointCalendarTitle',
        )
      : search?.medical
        ? t(
            remote
              ? 'modelSettings.consentJointConversationMedicalTitle'
              : 'modelSettings.consentMedicalTitle',
          )
        : jointWeb
          ? t('modelSettings.consentJointConversationWebTitle')
          : t('medicalAppointments.inferenceDisclosure.title'),
    information: copy.join('\n'),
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
