import { isConversationResponsesOptionCurrent } from '../../providers/openAiResponses/openAiResponsesCatalogPolicy';
import { apiKeyCatalogOptionCurrent } from '../../providers/apiKey/apiKeySelectionOptions';
import { canDiscloseAnalysisPhoto } from './analysisPhotoScope';
import type { ReviewedModelInputs } from './settingsConsentCatalog';
import { canDiscloseDirectPhoto } from './directPhotoConsentScope';
import { canDiscloseSelectedFile } from './selectedFileConsentScope';
import { useReadSavedSelectedFileConsent } from '../../providers/selection/useSavedSelectedFileConsent';
import { apiKeyRecipientDisplayName } from '../../providers/apiKey/apiKeyProviderRegistry';
import { canReuseConsent, consentRevision } from './consentRevision';
import { useEffect, useRef } from 'react';
import { chatGPTCredentialMutation } from '../../providers/chatGPTConsentIdentity';
import { apiCredentialMutation } from '../../voiceSettings/voiceConsentIdentity';
import type { ProviderSelectionOption } from '../../providers/selection/types';
import type { SettingsSearchChoices } from './settingsSearchGrants';
import { useModelSettingsServices } from './ModelSettingsServices';
import type { ProviderSelectionStore } from '../../providers/selection/types';
import { useSettingsDisclosure } from './useSettingsDisclosure';
import { disclosureFor } from './modelSettingsDisclosure';
export { disclosureFor } from './modelSettingsDisclosure';
import { apiKeyCredentialMutation } from '../../providers/apiKey/apiKeyCredentialMutation';

type Slot = 'conversation' | 'calendar';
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
  const readFileConsent = useReadSavedSelectedFileConsent();
  const { reviewDisclosure, disclosureSheet, cancelDisclosure } =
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
    // Only the canonical Conversation save may offer a file choice in the sheet.
    offered: Pick<ReviewedModelInputs, 'mealGeneration'> & {
      readonly reviewSelectedFile?: boolean;
      readonly saveLocal?: (current: () => boolean) => Promise<void>;
    } = {},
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
    const reviewFile =
      offered.reviewSelectedFile &&
      enabled &&
      slot === 'conversation' &&
      canDiscloseSelectedFile(option);
    const revision = consentRevision();
    const controller = new AbortController();
    pending.current = controller;
    const unsubscribe = credential?.subscribe(() => controller.abort());
    const current = () =>
      latest.current.owner === owner &&
      latest.current.key === key &&
      pending.current === controller &&
      !controller.signal.aborted &&
      witness() &&
      (!reviewFile || (canReuseConsent() && consentRevision() === revision)) &&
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
      const file = reviewFile
        ? await readFileConsent(option, store, controller.signal)
        : undefined;
      if (!current() || (reviewFile && !file?.current())) return false;
      const disclosure =
        enabled &&
        disclosureFor(
          slot,
          option,
          search,
          calendar ?? undefined,
          photoDisclosed,
          reviewed,
        );
      if (
        disclosure &&
        !file &&
        (await reuseApproval?.(
          {
            slot,
            option,
            search,
            photoDisclosed,
            mealRecords,
            signal: controller.signal,
            isCurrent: current,
          },
          store,
        )) &&
        (!calendar || (await calendar.alreadyApproved()))
      )
        return current() && (!calendar || calendar.isCurrent());
      const saveLocal =
        slot === 'conversation' &&
        !calendar &&
        !photoDisclosed &&
        !analysisPhotos &&
        !mealRecords &&
        !file &&
        option.privacyBoundary === 'on-device' &&
        search?.medical &&
        !search.web
          ? offered.saveLocal
          : undefined;
      const decision = disclosure
        ? await reviewDisclosure(
            disclosure,
            controller.signal,
            !!saveLocal,
            file
              ? {
                  enabled: file.enabled,
                  recipient: apiKeyRecipientDisplayName(disclosure.recipient),
                  model: option.displayName,
                }
              : undefined,
          )
        : 'approve';
      if (
        !current() ||
        (file && !file.current()) ||
        (calendar && !calendar.isCurrent()) ||
        decision === 'cancel'
      )
        return false;
      if (decision === 'keep-local') {
        if (!saveLocal) return false;
        await saveLocal(current);
        return current();
      }
      const written = disclosure
        ? {
            ...reviewed,
            mealRecords,
            mealGeneration,
            selectedFile: Boolean(file && decision === 'approve-files'),
            selectedFileGeneration: file?.generation,
          }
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
