import { MEAL_LIMITS, type MealEntry, type MealMenuItem } from '@orot/domain';
import { manualMenuItem } from './mealEdits';
import { menuNameKey } from './mealMenuRecognitionResponse';

function referenceKey(item: MealMenuItem): string | undefined {
  const ref = item.foodRef;
  return ref
    ? ref.kind === 'official_db'
      ? JSON.stringify([ref.kind, ref.code, ref.dataVersion])
      : JSON.stringify([ref.kind, ref.id])
    : undefined;
}

export interface MealMenuAutoFill {
  readonly meal: MealEntry;
  /** Names added to the meal, in reply order. */
  readonly added: readonly string[];
  /** New names left out because the meal already has the most menu items allowed. */
  readonly overflow: number;
}

/**
 * Puts names found by the AI straight into the meal (no suggestion step). Existing
 * items are never renamed, reordered or removed: only names the meal does not have yet
 * (ignoring spacing and letter case) are appended with AI name provenance, until the
 * 12-item limit. A verified catalog snapshot supplies the reference serving.
 * Repeated lookup cannot overwrite what the person typed or corrected.
 * Renaming an AI item later makes it `manual`
 * (`renameMenuItem`). The meal is returned unchanged when nothing new was added.
 */
export function fillRecognizedMenu(
  meal: MealEntry,
  names: readonly string[],
  now: string,
  catalog?: ReadonlyMap<string, MealMenuItem>,
): MealMenuAutoFill {
  const known = new Set(meal.menuItems.map(item => menuNameKey(item.name)));
  const knownRefs = new Set(meal.menuItems.map(item => referenceKey(item)));
  const items = [...meal.menuItems];
  const added: string[] = [];
  let overflow = 0;
  for (const raw of names) {
    const observed = raw.trim();
    const observedKey = menuNameKey(observed);
    const matched = catalog?.get(observedKey);
    const name = matched?.name ?? observed;
    const canonicalKey = menuNameKey(name);
    const reference = matched && referenceKey(matched);
    if (
      !observed ||
      observed.length > MEAL_LIMITS.menuNameLength ||
      known.has(observedKey) ||
      known.has(canonicalKey) ||
      (reference && knownRefs.has(reference))
    )
      continue;
    known.add(observedKey);
    known.add(canonicalKey);
    if (reference) knownRefs.add(reference);
    if (items.length >= MEAL_LIMITS.menuItemsPerMeal) {
      overflow += 1;
      continue;
    }
    items.push({
      ...(matched ?? manualMenuItem(name)),
      name,
      nameSource: 'ai',
    });
    added.push(name);
  }
  return {
    meal: added.length ? { ...meal, menuItems: items, updatedAt: now } : meal,
    added,
    overflow,
  };
}
