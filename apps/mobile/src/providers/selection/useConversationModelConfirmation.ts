import {
  chatGPTCredentialMutation,
  readChatGPTConsentCredential,
} from '../chatGPTConsentIdentity';
import { medGemmaSettingsSelectionTransaction } from './medGemmaSettingsSelectionTransaction';
import { isLocalMedGemmaSelection } from '../medgemma/localMedGemmaSelection';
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
import { optionalConversationExecutionModule } from '../../ragConversation/conversationExecutionNativeModule';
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
      const localSelection = isLocalMedGemmaSelection(selection);
      const search = {
        // Installing the local model never requires an external search grant.
        medical: !localSelection && (unifiedReview || searchChoices.medical),
        web:
          unifiedReview &&
          remote &&
          Boolean(currentPendingOption.provider.searchPublicWeb),
      };
      const saved = await consent.review(
        currentPendingOption,
        search,
        async (isCurrent, reviewedPhoto, reviewedSelectedFile) => {
          if (!isCurrent()) throw new Error('Settings save cancelled');
          const bridge = optionalConversationExecutionModule();
          if (localSelection) {
            if ((await bridge?.isPreparedOrdinaryLocalModel?.()) !== true)
              throw new Error('Local model is not prepared');
          } else {
            await bridge?.retireOrdinaryLocalModel?.(false);
          }
          if (!isCurrent()) throw new Error('Settings save cancelled');
          const scopedStore = localSelection
            ? medGemmaSettingsSelectionTransaction(
                selectionStore,
                () => bridge?.selectPreparedOrdinaryLocalModel?.(),
                isCurrent,
              )
            : undefined;
          await saveConsent(
            currentPendingOption,
            search,
            isCurrent,
            reviewedPhoto,
            reviewedSelectedFile,
            scopedStore,
          );
          if (!isCurrent()) throw new Error('Settings save cancelled');
          if (!localSelection) {
            await bridge?.retireOrdinaryLocalModel?.(true);
          }
          if (!isCurrent()) throw new Error('Settings save cancelled');
        },
        unifiedReview ? selectedFile.enabled : undefined,
      );
      if (!saved) return;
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
export { useEffectiveStockChoice } from './useEffectiveStockChoice';
