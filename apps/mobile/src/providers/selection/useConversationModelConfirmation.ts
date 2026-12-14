import { NativeEventEmitter } from 'react-native';
import { useEffect, useRef, useState } from 'react';
import {
  chatGPTCredentialMutation,
  readChatGPTConsentCredential,
} from '../chatGPTConsentIdentity';
import { useModelSettingsReview } from '../../agent/execution/useModelSettingsReview';
import { useModelConsentSave } from '../../agent/execution/useModelConsentSave';
import type { SettingsSearchChoices } from '../../agent/execution/settingsSearchGrants';
import type { ProviderSelectionScreenProps } from './ProviderSelectionScreenProps';
import type { useProviderSelectionNavigationState } from './providerSelectionNavigationState';
import type {
  ProviderSelection,
  ProviderSelectionOption,
  ProviderSelectionResolution,
  ProviderSelectionStore,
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
      const saved = await consent.review(
        currentPendingOption,
        search,
        async (isCurrent, reviewedPhoto) => {
          if (!isCurrent()) throw new Error('Settings save cancelled');
          await optionalConversationExecutionModule()?.retireOrdinaryLocalModel?.(
            false,
          );
          if (!isCurrent()) throw new Error('Settings save cancelled');
          await saveConsent(
            currentPendingOption,
            search,
            isCurrent,
            reviewedPhoto,
          );
          if (!isCurrent()) throw new Error('Settings save cancelled');
          await optionalConversationExecutionModule()?.retireOrdinaryLocalModel?.(
            true,
          );
          if (!isCurrent()) throw new Error('Settings save cancelled');
        },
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
    confirmSelection: () => {
      confirmSelection();
    },
    disclosureSheet: consent.disclosureSheet,
  };
}
/** The shared store may already be saved while native stock dispatch is vetoed. */
export function useEffectiveStockChoice(
  selectionStore: ProviderSelectionStore,
  checkNativeOrdinaryChoice: boolean,
) {
  const [savedSelection, setSelection] = useState<ProviderSelection | null>(
    null,
  );
  const [stockChoiceNeedsConfirmation, setNeedsConfirmation] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const confirmedRevision = useRef(0);
  useEffect(() => {
    let mounted = true;
    const revision = confirmedRevision.current;
    const current = () => mounted && confirmedRevision.current === revision;
    const bridge = checkNativeOrdinaryChoice
      ? optionalConversationExecutionModule()
      : undefined;
    const events = bridge?.ordinaryStockFallbackAllowed
      ? new NativeEventEmitter(bridge).addListener(
          'ConversationExecutionChanged',
          (event: { kind?: unknown } | null) => {
            if (!mounted || event?.kind !== 'ordinaryLocalChoiceChanged')
              return;
            confirmedRevision.current++;
            setSelection(null);
            setNeedsConfirmation(true);
            setLoading(false);
          },
        )
      : undefined;
    Promise.all([
      selectionStore.load(),
      Promise.resolve()
        .then(async () => {
          if (!bridge?.ordinaryStockFallbackAllowed)
            return Boolean(bridge?.openOrdinaryLocalText);
          return (await bridge.ordinaryStockFallbackAllowed()) !== true;
        })
        .catch(() => true),
    ])
      .then(([selection, needsConfirmation]) => {
        if (!current()) return;
        setNeedsConfirmation(needsConfirmation);
        setSelection(needsConfirmation ? null : selection);
      })
      .catch(() => {
        if (current()) setLoadError(true);
      })
      .finally(() => {
        if (current()) setLoading(false);
      });
    return () => {
      mounted = false;
      events?.remove();
    };
  }, [selectionStore, checkNativeOrdinaryChoice]);
  return {
    savedSelection,
    loading,
    loadError,
    stockChoiceNeedsConfirmation,
    setSavedSelection(selection: ProviderSelection) {
      confirmedRevision.current++;
      setLoading(false);
      setLoadError(false);
      setNeedsConfirmation(false);
      setSelection(selection);
    },
  };
}
