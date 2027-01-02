import { isConversationResponsesOptionCurrent } from '../../providers/openAiResponses/openAiResponsesCatalogPolicy';
import { apiKeyCatalogOptionCurrent } from '../../providers/apiKey/apiKeySelectionOptions';
import { canDiscloseAnalysisPhoto } from './analysisPhotoScope';
import type { ReviewedModelInputs } from './settingsConsentCatalog';
import { canDiscloseDirectPhoto } from './directPhotoConsentScope';
import { disclosedFileTransfer } from './selectedFileConsentScope';
import { canReuseConsent, consentRevision } from './consentRevision';
import { useEffect, useRef } from 'react';
import { chatGPTCredentialMutation } from '../../providers/chatGPTConsentIdentity';
import { apiCredentialMutation } from '../../voiceSettings/voiceConsentIdentity';
import type { ProviderSelectionOption } from '../../providers/selection/types';
import type { SettingsSearchChoices } from './settingsSearchGrants';
import { useModelSettingsServices } from './ModelSettingsServices';
import type { ProviderSelectionStore } from '../../providers/selection/types';
import { settingsConsentAuthority } from '../../storage/settingsConsentAuthority';
import { finishEarlierWithdrawals } from '../../storage/inferenceConsentStorage';
import { useUnifiedConsent } from './useUnifiedConsent';
import type { JointCalendarReview } from './prepareJointCalendarReview';
import { disclosureFor } from './modelSettingsDisclosure';
import type { DisclosureKind } from './settingsDisclosureSummary';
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
  const {
    addedToStoredConsent,
    reuseApproval,
    prepareJointCalendarReview,
    reviewMealPhotos,
  } = useModelSettingsServices();
  const { ask, disclosureSheet, cancelDisclosure } = useUnifiedConsent();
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
      /** Save only the choice; the search it can use was not agreed to. */
      withoutConsent?: boolean,
    ) => Promise<void>,
    // Only the canonical Conversation save includes selected-file transfer in the unified sheet.
    offered: {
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
    let revision = consentRevision();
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
      await finishEarlierWithdrawals();
      revision = consentRevision();
      const settings =
        enabled && settingsPhotoReview && slot === 'conversation';
      // Fold selected PDF/TXT file transfer into the unified disclosure and single-tap grant.
      const reviewed = {
        directPhoto: settings && canDiscloseDirectPhoto(option),
        analysisPhotos: settings && canDiscloseAnalysisPhoto(option),
        selectedFile,
      };
      const mealPhotos = settings
        ? ((await reviewMealPhotos?.(option, store)) ?? null)
        : null;
      if (!current()) return false;
      const disclosureWith = (
        joined?: JointCalendarReview,
        added?: readonly DisclosureKind[],
      ) =>
        enabled
          ? disclosureFor(
              slot,
              option,
              search,
              joined,
              reviewed.directPhoto,
              reviewed,
              // Its photo texts are parts of their own on the same sheet.
              mealPhotos && { paragraphs: [], menu: mealPhotos.menu },
              added,
            )
          : null;
      const approved =
        disclosureWith() !== null &&
        (await reuseApproval?.(
          {
            slot,
            option,
            search,
            photoDisclosed: reviewed.directPhoto,
            selectedFileDisclosed: selectedFile !== undefined,
            signal: controller.signal,
            isCurrent: current,
          },
          store,
        )) === true;
      // One write can store both when both are missing; otherwise each keeps its own.
      const joint =
        enabled && slot === 'conversation' && !approved && current()
          ? await prepareJointCalendarReview?.(
              option,
              search,
              controller.signal,
              current,
              store,
            )
          : null;
      const calendar =
        joint && !(await joint.alreadyApproved()) ? joint : undefined;
      const isCurrent = () => current() && (!calendar || calendar.isCurrent());
      if (!isCurrent()) return false;
      const added =
        enabled && slot === 'conversation' && !approved
          ? await addedToStoredConsent?.(option, controller.signal, store)
          : undefined;
      if (!isCurrent()) return false;
      const summary = disclosureWith(calendar, added);
      const photoParts = ((await mealPhotos?.parts()) ?? []).map(part => ({
        ...part,
        grant: (live: () => boolean) =>
          part.grant(live).catch(async (error: unknown) => {
            // One tap, one result: the model stored with these photos does not count either.
            if (!approved)
              await Promise.allSettled(
                (calendar ? [slot, 'calendar' as const] : [slot]).map(each =>
                  settingsConsentAuthority(each).suspend(),
                ),
              );
            throw error;
          }),
      }));
      const answer = enabled
        ? await ask({
            own: [
              ...(summary
                ? // The choice and its consent are one write, made below.
                  [
                    {
                      section: slot,
                      summary,
                      missing: !approved,
                      grant: async () => undefined,
                    },
                  ]
                : []),
              ...photoParts,
            ],
            // Without a transfer of its own only optional consents are asked.
            sends:
              disclosureFor(slot, option, undefined, undefined, false) !== null,
            saving: slot,
            confirmed: settings
              ? { providerId: option.provider.id, modelId: option.modelId }
              : undefined,
            calendarJoined: calendar !== undefined,
            signal: controller.signal,
            isCurrent,
            store,
          })
        : { agreed: true, grant: async () => undefined };
      if (!answer || !isCurrent()) return false;
      if (approved) {
        // The grants of this choice stay as they are.
        await answer.grant(current);
        return isCurrent() ? 'unchanged' : false;
      }
      if (!answer.agreed) {
        const saved = offered.saveLocal
          ? await offered.saveLocal(current)
          : await commit(current, {}, true).then(() => true as const);
        return current() ? saved : false;
      }
      const written = summary ? reviewed : {};
      if (calendar) await calendar.commit(written);
      else await commit(current, written);
      // The same tap, after the choice it belongs to was saved.
      await answer.grant(current);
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
