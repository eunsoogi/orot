import { isConversationResponsesOptionCurrent } from '../../providers/openAiResponses/openAiResponsesCatalogPolicy';
import { apiKeyCatalogOptionCurrent } from '../../providers/apiKey/apiKeySelectionOptions';
import { apiKeyRecipientDisplayName } from '../../providers/apiKey/apiKeyProviderRegistry';
import { canDiscloseAnalysisPhoto } from './analysisPhotoScope';
import type { ReviewedModelInputs } from './settingsConsentCatalog';
import { canDiscloseDirectPhoto } from './directPhotoConsentScope';
import { canDiscloseSelectedFile } from './selectedFileConsentScope';
import type { JointCalendarReview } from './prepareJointCalendarReview';
import { useEffect, useRef } from 'react';
import { t } from '../../i18n';
import { chatGPTCredentialMutation } from '../../providers/chatGPTConsentIdentity';
import { apiCredentialMutation } from '../../voiceSettings/voiceConsentIdentity';
import type { ProviderSelectionOption } from '../../providers/selection/types';
import type { SettingsSearchChoices } from './settingsSearchGrants';
import type { SettingsDisclosureSummary } from './settingsDisclosureSummary';
import { settingsConsentRecipient } from './settingsConsentRecipient';
import { useModelSettingsServices } from './ModelSettingsServices';
import type { ProviderSelectionStore } from '../../providers/selection/types';
import { useSettingsDisclosure } from './useSettingsDisclosure';
import { apiKeyCredentialMutation } from '../../providers/apiKey/apiKeyCredentialMutation';
import { conversationTransmissionCopy } from './conversationTransmissionDisclosure';
import { apiKeySelectionNotices } from '../../providers/apiKey/ApiKeyVendorNotices';

type Slot = 'conversation' | 'calendar';
/** Exported for tests; the hook below is the only production caller. */
export function disclosureFor(
  slot: Slot,
  option: ProviderSelectionOption,
  search: SettingsSearchChoices | undefined,
  calendar: JointCalendarReview | undefined,
  photoDisclosed: boolean,
  { mealRecords, analysisPhotos, selectedFile }: ReviewedModelInputs = {},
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
    copy.push(t('modelSettings.consentMealRecords'));
  if (analysisPhotos && slot === 'conversation' && remote)
    copy.push(t('modelSettings.consentAnalysisPhotos', displayTarget));
  if (photoDisclosed)
    copy.push(t('ragConversation.photo.imageSettingsConsent', displayTarget));
  if (selectedFile)
    copy.push(
      t('ragConversation.file.settingsConsentDisclosure', displayTarget),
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

/** Ownership survives the native sheet, not a replaced account, hidden route or changed selection. No grants here. */
export function useModelSettingsReview(
  slot: Slot,
  enabled: boolean,
  owner: object,
  key: string,
  store: ProviderSelectionStore,
  settingsPhotoReview = false,
) {
  const { reuseApproval, prepareJointCalendarReview } =
    useModelSettingsServices();
  const { confirmDisclosure, disclosureSheet, cancelDisclosure } =
    useSettingsDisclosure();
  const latest = useRef({ owner, key });
  latest.current = { owner, key };
  const pending = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      pending.current?.abort();
      cancelDisclosure();
    },
    [owner, key, cancelDisclosure],
  );

  const review = async (
    option: ProviderSelectionOption,
    search: SettingsSearchChoices | undefined,
    commit: (
      isCurrent: () => boolean,
      reviewed: ReviewedModelInputs,
    ) => Promise<void>,
    // Named offers come only from Settings; an absent file offer keeps that grant.
    offered: Pick<ReviewedModelInputs, 'mealGeneration' | 'selectedFile'> = {},
  ) => {
    if (
      pending.current ||
      latest.current.owner !== owner ||
      latest.current.key !== key
    )
      return false;
    const credential = !enabled
      ? undefined
      : option.provider.id.startsWith('chatgpt-plan:')
        ? chatGPTCredentialMutation
        : option.provider.id === 'openai-api-decisions'
          ? apiCredentialMutation
          : apiKeyCredentialMutation(option.provider.id);
    const witness = credential ? credential.capture() : () => true;
    if (!witness) return false;
    const controller = new AbortController();
    pending.current = controller;
    const unsubscribe = credential?.subscribe(() => controller.abort());
    const current = () =>
      latest.current.owner === owner &&
      latest.current.key === key &&
      pending.current === controller &&
      !controller.signal.aborted &&
      witness() &&
      apiKeyCatalogOptionCurrent(option) &&
      isConversationResponsesOptionCurrent(option);
    try {
      const calendar =
        enabled && slot === 'conversation'
          ? await prepareJointCalendarReview?.(
              option,
              search,
              controller.signal,
              current,
              store,
            )
          : null;
      if (!current() || (calendar && !calendar.isCurrent())) return false;
      const settings =
        enabled && settingsPhotoReview && slot === 'conversation';
      const photoDisclosed = settings && canDiscloseDirectPhoto(option);
      const analysisPhotos = settings && canDiscloseAnalysisPhoto(option);
      const reviewed = { directPhoto: photoDisclosed, analysisPhotos };
      // Retain a saved meal permission; only Diet Settings can newly offer it.
      const mealGeneration =
        settings && option.privacyBoundary === 'selected-context-remote'
          ? offered.mealGeneration
          : undefined;
      const mealRecords = mealGeneration !== undefined;
      const selectedFileDisclosed =
        offered.selectedFile &&
        enabled &&
        slot === 'conversation' &&
        canDiscloseSelectedFile(option);
      const selectedFile = selectedFileDisclosed === true;
      const inputs = { ...reviewed, selectedFile };
      const disclosure =
        enabled &&
        disclosureFor(
          slot,
          option,
          search,
          calendar ?? undefined,
          photoDisclosed,
          inputs,
        );
      if (
        disclosure &&
        (await reuseApproval?.(
          {
            slot,
            option,
            search,
            photoDisclosed,
            mealRecords,
            selectedFileDisclosed,
            signal: controller.signal,
            isCurrent: current,
          },
          store,
        )) &&
        (!calendar || (await calendar.alreadyApproved()))
      )
        return current() && (!calendar || calendar.isCurrent());
      if (
        disclosure &&
        !(await confirmDisclosure(disclosure, controller.signal))
      )
        return false;
      if (!current() || (calendar && !calendar.isCurrent())) return false;
      const written = disclosure
        ? { ...inputs, mealRecords, mealGeneration }
        : {};
      if (calendar) await calendar.commit(written);
      else await commit(current, written);
      // The joint writer already settled; a later Calendar-only change must not strand the Conversation picker.
      return current();
    } finally {
      if (pending.current === controller) pending.current = null;
      unsubscribe?.();
    }
  };
  return {
    review,
    disclosureSheet,
    isReviewing: () => pending.current !== null,
  };
}
