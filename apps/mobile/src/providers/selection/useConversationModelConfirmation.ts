import { appleFoundationModelsProvider } from '../apple';
import { providerSelectionStore } from './keychainSelectionStore';
import { APPLE_FOUNDATION_MODEL_SELECTION_ID } from './options';
import { sameSelection } from './savedSelectionRecord';
import { rememberTextModel } from './savedTextModel';
import { rememberReviewedChatGPTCatalog } from './chatGPTCatalogReceipt';
import {
  chatGPTCredentialMutation,
  readChatGPTConsentCredential,
} from '../chatGPTConsentIdentity';
import { useModelSettingsReview } from '../../agent/execution/useModelSettingsReview';
import { useModelConsentSave } from '../../agent/execution/useModelConsentSave';
import { useSavedSelectedFileConsent } from './useSavedSelectedFileConsent';
import type { SettingsSearchChoices } from '../../agent/execution/settingsSearchGrants';
import type { ProviderSelectionScreenProps } from './ProviderSelectionScreenProps';
import type { useProviderSelectionNavigationState } from './providerSelectionNavigationState';
import type {
  ProviderSelection,
  ProviderSelectionOption,
  ProviderSelectionResolution,
} from './types';

/** Owns the current model draft through the shared consent sheet and settings writer. */
export function useConversationModelConfirmation({
  presentation,
  navigationRouteKey,
  selectionStore,
  onSelectionCommitted,
  pendingSelection,
  pendingResolution,
  currentPendingOption,
  confirmationOption,
  searchChoices,
  mealGeneration,
  saving,
  setSaving,
  setSaveError,
  setSavedSelection,
  setPendingOption,
  publishNavigationState,
}: Pick<
  ProviderSelectionScreenProps,
  | 'presentation'
  | 'navigationRouteKey'
  | 'selectionStore'
  | 'onSelectionCommitted'
> & {
  pendingSelection: ProviderSelection | null;
  pendingResolution: ProviderSelectionResolution | null;
  currentPendingOption: ProviderSelectionOption | undefined;
  confirmationOption: ProviderSelectionOption | null;
  searchChoices: SettingsSearchChoices;
  mealGeneration?: string;
  saving: boolean;
  setSaving: (value: boolean) => void;
  setSaveError: (value: boolean) => void;
  setSavedSelection: (value: ProviderSelection) => void;
  setPendingOption: (value: ProviderSelectionOption | null) => void;
  publishNavigationState: ReturnType<
    typeof useProviderSelectionNavigationState
  >;
}) {
  const saveConsent = useModelConsentSave('conversation', selectionStore);
  const selectedFile = useSavedSelectedFileConsent(selectionStore);
  const unifiedReview = presentation === 'settings-provider';
  const consent = useModelSettingsReview(
    'conversation',
    unifiedReview,
    selectionStore,
    JSON.stringify([
      presentation,
      navigationRouteKey,
      pendingSelection,
      pendingResolution?.ok,
      confirmationOption?.privacyBoundary,
      Boolean(confirmationOption?.provider.searchPublicWeb),
      searchChoices,
      mealGeneration,
      selectedFile.enabled,
    ]),
    selectionStore,
    unifiedReview, // Only the canonical Settings disclosure may approve a photo.
  );
  async function confirmSelection() {
    if (
      !currentPendingOption ||
      !pendingSelection ||
      saving ||
      consent.isReviewing() ||
      !pendingResolution?.ok
    )
      return;
    const selection = pendingSelection;
    const titleOwner = selection.providerId.startsWith('chatgpt-plan:')
      ? chatGPTCredentialMutation.capture()
      : undefined;
    publishNavigationState({
      hasPendingSelection: true,
      isSavingSelection: true,
    });
    setSaving(true);
    setSaveError(false);
    let selectionSaved = false;
    try {
      const remote =
        currentPendingOption.privacyBoundary === 'selected-context-remote';
      const search = {
        // Europe PMC permission is separate from on-device inference and is
        // included only through an applicable explicit settings review.
        medical: unifiedReview || searchChoices.medical,
        web:
          unifiedReview &&
          remote &&
          Boolean(currentPendingOption.provider.searchPublicWeb),
      };
      const candidate = currentPendingOption;
      // Optional literature is not the admission for this one on-device model.
      // Capture the exact stock selection owner before the sheet awaits a tap.
      const localWitness =
        unifiedReview &&
        selectionStore === providerSelectionStore &&
        candidate.provider === appleFoundationModelsProvider &&
        candidate.privacyBoundary === 'on-device' &&
        candidate.availability.status === 'available' &&
        pendingResolution.provider === candidate.provider &&
        candidate.modelId === APPLE_FOUNDATION_MODEL_SELECTION_ID
          ? providerSelectionStore.liveWitness()
          : undefined;
      const previous = localWitness
        ? await providerSelectionStore.loadStrict().catch(() => undefined)
        : undefined;
      const saveLocal =
        previous !== undefined && localWitness?.()
          ? async (isCurrent: () => boolean) => {
              if (!isCurrent() || !localWitness())
                throw new Error('Settings save cancelled');
              // In particular, do not suspend an already saved matching
              // grant when its approval probe could not re-confirm it.
              if (sameSelection(previous, selection)) return;
              await saveConsent(
                candidate,
                undefined,
                isCurrent,
                {},
                {
                  previous,
                  witness: localWitness,
                },
              );
            }
          : undefined;
      const saved = await consent.review(
        currentPendingOption,
        search,
        (isCurrent, reviewed) =>
          saveConsent(currentPendingOption, search, isCurrent, reviewed),
        {
          mealGeneration: unifiedReview && remote ? mealGeneration : undefined,
          selectedFile: unifiedReview ? selectedFile.enabled : undefined,
          saveLocal,
        },
      );
      if (!saved) return;
      // A legacy account may only persist its prior explicit list after the
      // existing review has established the credential epoch.
      await rememberReviewedChatGPTCatalog(currentPendingOption).catch(
        () => undefined,
      );
      // Both the regular and joint review paths have now committed the pair.
      // Optional catalog metadata cannot grant consent or undo that choice.
      await rememberTextModel(
        selectionStore,
        currentPendingOption,
        () => true,
      ).catch(() => undefined);
      // Capture the selected row only after explicit confirmation, under the
      // original account mutation witness. Copy failure must not undo consent.
      if (titleOwner?.() && selectionStore.rememberTitle) {
        try {
          const credential = await readChatGPTConsentCredential();
          if (titleOwner() && credential?.isCurrent())
            await selectionStore.rememberTitle(
              selection,
              {
                name: currentPendingOption.displayName.trim(),
                epoch: credential.epoch,
              },
              () => titleOwner() && credential.isCurrent(),
            );
        } catch {
          // The saved pair and authorization remain authoritative.
        }
      }
      setSavedSelection(selection);
      setPendingOption(null);
      selectionSaved = true;
      publishNavigationState(
        { hasPendingSelection: false, isSavingSelection: false },
        true,
      );
      setSaving(false);
      // Loading a saved choice never routes a provider; only explicit confirmation does.
      onSelectionCommitted?.(selection, pendingResolution.provider);
    } catch {
      setSaveError(true);
    } finally {
      if (!selectionSaved) {
        publishNavigationState({
          hasPendingSelection: true,
          isSavingSelection: false,
        });
      }
      setSaving(false);
    }
  }

  return {
    unifiedReview,
    selectedFile,
    confirmSelection: () => {
      confirmSelection();
    },
    disclosureSheet: consent.disclosureSheet,
  };
}
