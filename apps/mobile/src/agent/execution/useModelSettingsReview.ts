import { isConversationResponsesOptionCurrent } from '../../providers/openAiResponses/openAiResponsesCatalogPolicy';
import { apiKeyCatalogOptionCurrent } from '../../providers/apiKey/apiKeySelectionOptions';
import { canDiscloseAnalysisPhoto } from './analysisPhotoScope';
import type { ReviewedModelInputs } from './settingsConsentCatalog';
import { canDiscloseDirectPhoto } from './directPhotoConsentScope';
import { disclosedFileTransfer } from './selectedFileConsentScope';
import { canReuseConsent, consentRevision } from './consentRevision';
import { overseasTransferSelected } from './overseasTransferSelection';
import { useEffect, useRef } from 'react';
import { chatGPTCredentialMutation } from '../../providers/chatGPTConsentIdentity';
import { apiCredentialMutation } from '../../voiceSettings/voiceConsentIdentity';
import type { ProviderSelectionOption } from '../../providers/selection/types';
import type { SettingsSearchChoices } from './settingsSearchGrants';
import { useModelSettingsServices } from './ModelSettingsServices';
import { useSettingsConsentReadServices } from './SettingsConsentReadServices';
import type { ProviderSelectionStore } from '../../providers/selection/types';
import { useSettingsDisclosure } from './useSettingsDisclosure';
import { disclosureFor } from './modelSettingsDisclosure';
import { settingsConsentAuthority } from '../../storage/settingsConsentAuthority';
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
  const { reuseApproval, prepareJointCalendarReview, reviewMealPhotos } =
    useModelSettingsServices();
  const transferSelected =
    useSettingsConsentReadServices().overseasTransferSelected ??
    overseasTransferSelected;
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
    // Only the canonical Conversation save includes selected-file transfer in the unified sheet.
    offered: Pick<ReviewedModelInputs, 'mealGeneration'> & {
      readonly reviewSelectedFile?: boolean;
      readonly saveLocal?: (
        current: () => boolean,
      ) => Promise<true | 'unchanged'>;
    } = {},
  ): Promise<boolean | 'unchanged'> => {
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
    const selectedFile =
      offered.reviewSelectedFile && enabled && slot === 'conversation'
        ? disclosedFileTransfer(option)
        : undefined;
    const selectedFileDisclosed = selectedFile !== undefined;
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
      canReuseConsent() &&
      consentRevision() === revision &&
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
      // Fold selected PDF/TXT file transfer into the unified disclosure and single-tap grant.
      const reviewed = {
        directPhoto: photoDisclosed,
        analysisPhotos,
        selectedFile,
      };
      // Retain a saved meal permission; only Diet Settings can newly offer it.
      const mealGeneration =
        settings && option.privacyBoundary === 'selected-context-remote'
          ? offered.mealGeneration
          : undefined;
      const mealRecords = mealGeneration !== undefined;
      const mealPhotos = settings
        ? ((await reviewMealPhotos?.(option, store)) ?? null)
        : null;
      if (!current()) return false;
      const disclosure =
        enabled &&
        disclosureFor(
          slot,
          option,
          search,
          calendar ?? undefined,
          photoDisclosed,
          reviewed,
          mealPhotos,
        );
      const approved =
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
        (!calendar || (await calendar.alreadyApproved())) &&
        !(await mealPhotos?.needed());
      const unchanged = () =>
        current() && (!calendar || calendar.isCurrent()) ? 'unchanged' : false;
      if (approved && (await transferSelected().catch(() => false)))
        return unchanged();
      const saveLocal =
        slot === 'conversation' &&
        !calendar &&
        !photoDisclosed &&
        !analysisPhotos &&
        !mealRecords &&
        !selectedFileDisclosed &&
        option.privacyBoundary === 'on-device' &&
        search?.medical &&
        !search.web
          ? offered.saveLocal
          : undefined;
      const decision = disclosure
        ? await reviewDisclosure(disclosure, controller.signal, !!saveLocal)
        : 'approve';
      if (
        !current() ||
        (calendar && !calendar.isCurrent()) ||
        decision === 'cancel'
      )
        return false;
      if (decision === 'keep-local') {
        if (!saveLocal) return false;
        const saved = await saveLocal(current);
        return current() ? saved : false;
      }
      // The sheet only asked for the overseas transfer row; the grants stay as they are.
      if (approved) return unchanged();
      const written = disclosure
        ? {
            ...reviewed,
            mealRecords,
            mealGeneration,
          }
        : {};
      if (calendar) await calendar.commit(written);
      else await commit(current, written);
      // The same tap, after the choice it belongs to was saved.
      if (mealPhotos && !(await mealPhotos.grant(current))) {
        // One tap, one result: a part that was stored before does not count either.
        await Promise.allSettled(
          (calendar ? [slot, 'calendar' as const] : [slot]).map(each =>
            settingsConsentAuthority(each).suspend(),
          ),
        );
        throw new Error('Meal photo consent was not saved');
      }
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
