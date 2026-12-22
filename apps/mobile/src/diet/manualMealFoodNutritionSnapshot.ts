import type { MealMenuItem } from '@orot/domain';
import {
  calculateMealFoodAmount,
  hasLegacyMealShareMismatch,
  initialMealFoodAmount,
} from './mealFoodPortion';
import { editMealFoodSnapshot } from './mealFoodSnapshot';

/** Edit nutrition facts without changing the amount the person recorded.
 * Rebase a coherent measured portion or an explicitly re-anchored basis
 * in the recorded unit. An ambiguous historical split cannot be rebased. */
export function prepareManualNutritionSnapshot(
  previous: MealMenuItem,
  edited: MealMenuItem,
  enteredBasisAmount = false,
): MealMenuItem | null {
  const next = editMealFoodSnapshot(previous, edited);
  const entered = previous.enteredQuantity;
  if (!entered || entered.unit === 'servings') return next;
  const basisChanged =
    previous.servingUnit !== next.servingUnit ||
    previous.servingAmount !== next.servingAmount ||
    previous.servingLabel !== next.servingLabel;
  if (!basisChanged) return next;

  // A stale historical ratio is not evidence for a new basis. A serving-count
  // label does not supply a physical conversion either.
  if (next.servingUnit !== entered.unit) return null;

  const sameUnit = previous.servingUnit === entered.unit;
  if (sameUnit && previous.servingAmount === next.servingAmount) return next;

  // On older split rows, the original individual portion may have been
  // chosen separately. Neither the old group ratio nor the new label can
  // establish this person's original amount when those inputs disagree.
  if (hasLegacyMealShareMismatch(previous)) return null;
  if (!sameUnit && !enteredBasisAmount) return null;

  const draft = initialMealFoodAmount(previous);
  if (sameUnit) {
    const prior = calculateMealFoodAmount(
      previous,
      draft,
      previous.sharePeople,
    );
    if (
      !prior ||
      prior.portion !== previous.portion ||
      prior.shareTotal !== previous.shareTotal ||
      prior.sharePeople !== previous.sharePeople
    )
      // A new denominator cannot tell us which old physical amount was intended.
      return null;
  }

  const rebased = calculateMealFoodAmount(next, draft, previous.sharePeople);
  return rebased ? { ...next, ...rebased } : null;
}
