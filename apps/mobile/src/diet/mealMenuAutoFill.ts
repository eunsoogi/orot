import { MEAL_LIMITS, type MealEntry, type MealMenuItem } from '@orot/domain';
import { manualMenuItem } from './mealEdits';
import {
  canLinkMealFoodNutrition,
  linkMealFoodSnapshot,
  type MealMenuCatalogMatch,
} from './mealFoodSnapshot';
import { menuNameKey } from './mealMenuRecognitionResponse';
import {
  distinctMealCatalogVariants,
  mealProductKey,
} from './mealMenuCatalogLabel';
import { printedRetailTitleKey } from './mealMenuCatalogPrintedNutrition';
import { conflictsObservedMealProductSigns } from './mealMenuObservedTitle';

function referenceKey(item: MealMenuItem): string | undefined {
  const ref = item.foodRef;
  return ref
    ? ref.kind === 'official_db'
      ? JSON.stringify([ref.kind, ref.code, ref.dataVersion])
      : JSON.stringify([ref.kind, ref.id])
    : undefined;
}

/** Equivalent recorded spellings can be coalesced, but a common official code
 * is never proof of identity. Meaningful marks and explicit variants stay. */
function sameObservedSpelling(left: string, right: string) {
  return (
    printedRetailTitleKey(left) === printedRetailTitleKey(right) ||
    (mealProductKey(left) === mealProductKey(right) &&
      !conflictsObservedMealProductSigns(left, right) &&
      !conflictsObservedMealProductSigns(right, left))
  );
}

/** One bounded recognition reply can include independently observed menus
 * whose strongest All hits coincide. Keep each observed display identity. */
function separateObservedMenuNames(
  names: readonly string[],
  catalog?: ReadonlyMap<string, MealMenuCatalogMatch>,
) {
  const separate = new Set<string>();
  const observed = names.flatMap(name => {
    const key = menuNameKey(name);
    const item = catalog?.get(key);
    if (item?.foodRef?.kind !== 'official_db') return [];
    if (distinctMealCatalogVariants(name, item.catalogName ?? item.name))
      separate.add(key);
    return [{ name, key, item }];
  });
  for (const [index, left] of observed.entries()) {
    for (const right of observed.slice(index + 1)) {
      if (
        (referenceKey(left.item) === referenceKey(right.item) ||
          menuNameKey(left.item.name) === menuNameKey(right.item.name)) &&
        !sameObservedSpelling(left.name, right.name)
      ) {
        separate.add(left.key);
        separate.add(right.key);
      }
    }
  }
  return separate;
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
 * A repeat lookup can attach a current reference to an existing name-only
 * AI row; it cannot overwrite what the person typed, corrected or linked.
 */
export function fillRecognizedMenu(
  meal: MealEntry,
  names: readonly string[],
  now: string,
  catalog?: ReadonlyMap<string, MealMenuCatalogMatch>,
): MealMenuAutoFill {
  const known = new Set(meal.menuItems.map(item => menuNameKey(item.name)));
  const separate = separateObservedMenuNames(names, catalog);
  const items = [...meal.menuItems];
  const added: string[] = [];
  let overflow = 0;
  let linked = false;
  for (const raw of names) {
    const observed = raw.trim();
    const observedKey = menuNameKey(observed);
    const candidate: MealMenuCatalogMatch =
      catalog?.get(observedKey) ?? manualMenuItem(observed);
    // Use the raw observation and both exact names of the winning row. Strip
    // the temporary canonical name before invoking either persistence path.
    const { catalogName, ...snapshot } = candidate;
    const isIndependent = separate.has(observedKey);
    const name = isIndependent ? observed : snapshot.name;
    const exactKeys = new Set(
      isIndependent
        ? [observedKey]
        : [observedKey, menuNameKey(name), menuNameKey(catalogName ?? name)],
    );
    const reference = referenceKey(snapshot);
    const linkedSpelling =
      reference !== undefined &&
      items.some(
        item =>
          referenceKey(item) === reference &&
          sameObservedSpelling(item.name, observed),
      );
    if (snapshot.foodRef && !linkedSpelling) {
      const matching = items.filter(item =>
        exactKeys.has(menuNameKey(item.name)),
      );
      const previous = matching.length === 1 ? matching[0] : undefined;
      if (previous && canLinkMealFoodNutrition(previous)) {
        const next = linkMealFoodSnapshot(previous, snapshot);
        if (next) {
          items[items.indexOf(previous)] = next;
          linked = true;
        }
        continue;
      }
    }
    if (
      !observed ||
      observed.length > MEAL_LIMITS.menuNameLength ||
      [...exactKeys].some(key => known.has(key)) ||
      linkedSpelling
    )
      continue;
    for (const key of exactKeys) known.add(key);
    if (items.length >= MEAL_LIMITS.menuItemsPerMeal) {
      overflow += 1;
      continue;
    }
    items.push({
      ...snapshot,
      name,
      nameSource: 'ai',
    });
    added.push(name);
  }
  return {
    meal:
      added.length || linked
        ? { ...meal, menuItems: items, updatedAt: now }
        : meal,
    added,
    overflow,
  };
}
