import { useEffect } from 'react';
import { prepareFeaturePhotoModelAccount } from '../calendarDecisions/mealPhotoDecisionsAdapter';
import type { KeychainProviderSelectionStore } from './keychainSelectionStore';
import { InferenceConsentReceiptsNotStored } from '../../agent/execution/rememberedInferenceConsent';
import { sameSelection } from './savedSelectionRecord';
import { UnifiedConsentGrantError } from '../../agent/execution/unifiedConsent';
import { useUnifiedConsent } from '../../agent/execution/useUnifiedConsent';
import {
  reviewMealPhotosForOption,
  type MealPhotoUse,
} from '../../diet/mealPhotoSettingsConsent';
import { finishEarlierWithdrawals } from '../../storage/inferenceConsentStorage';
import type { ProviderSelection, ProviderSelectionOption } from './types';

/** The unified consent of a model that receives meal photos, asked only by its save. */
export function useMealPhotoConsent(use: MealPhotoUse, focused: boolean) {
  const { ask, cancelDisclosure, disclosureSheet } = useUnifiedConsent();
  useEffect(() => {
    if (!focused) cancelDisclosure();
  }, [cancelDisclosure, focused]);

  /**
   * Shows the consent before a choice is saved. Resolves `null` when it was cancelled,
   * otherwise the grant to record once the choice was saved; it throws when it was not.
   */
  const confirm = async (
    option: ProviderSelectionOption,
    isCurrent: () => boolean,
  ): Promise<((current: () => boolean) => Promise<void>) | null> => {
    await finishEarlierWithdrawals();
    const own =
      (await (await reviewMealPhotosForOption(use, option))?.parts(true)) ?? [];
    const answer = await ask({
      own,
      sends: own.length > 0,
      saving: use,
      confirmed: { providerId: option.provider.id, modelId: option.modelId },
      signal: new AbortController().signal,
      isCurrent,
    });
    if (!answer) return null;
    return async current => {
      try {
        await answer.grant(current);
      } catch (error) {
        const receipt =
          error instanceof UnifiedConsentGrantError
            ? error.missingReceipt
            : undefined;
        // Only the part associated with this choice, not another meal model or
        // another part of the unified sheet, can explain a partial save here.
        if (receipt && own.includes(receipt.part)) throw receipt.proof;
        throw error;
      }
    };
  };
  return { confirm, disclosureSheet };
}

/** The notice describes this save, only while the exact newly committed choice
 * and the known absent receipt proof still belong to the active owners. */
async function currentMealPhotoPartialSave(
  error: unknown,
  expected: ProviderSelection | null,
  target: ProviderSelection,
  choiceCurrent: () => boolean,
  readChoice: () => Promise<ProviderSelection | null>,
) {
  if (
    !(error instanceof InferenceConsentReceiptsNotStored) ||
    sameSelection(expected, target)
  )
    return;
  const current = () => choiceCurrent() && error.current();
  if (current() && sameSelection(await readChoice(), target) && current())
    return current;
}

/** Selection and receipt live in different stores. Report a partial save only
 * when the original selection replacement and failed receipt evidence agree. */
export async function commitMealPhotoChoice({
  kind,
  pending,
  store,
  captured,
  current,
  grant,
  onSaved,
}: {
  kind: 'menu' | 'diet';
  pending: ProviderSelectionOption;
  store: KeychainProviderSelectionStore;
  captured: () => boolean;
  current: () => boolean;
  grant: (current: () => boolean) => Promise<void>;
  onSaved: (target: ProviderSelection) => void;
}): Promise<'saved' | (() => boolean)> {
  const expected = await store.loadStrict();
  const target = { providerId: pending.provider.id, modelId: pending.modelId };
  const canWrite = await prepareFeaturePhotoModelAccount(
    kind,
    pending,
    current,
  );
  const committed = await store.replaceOwned(
    expected,
    target,
    captured,
    canWrite,
  );
  if (!canWrite() || !committed?.())
    throw new Error('Feature photo model selection changed');
  onSaved(target);
  try {
    await grant(canWrite);
    return 'saved';
  } catch (error) {
    const proof = await currentMealPhotoPartialSave(
      error,
      expected,
      target,
      () => canWrite() && committed(),
      () => store.loadStrict(),
    );
    if (proof?.()) return proof;
    throw error;
  }
}
