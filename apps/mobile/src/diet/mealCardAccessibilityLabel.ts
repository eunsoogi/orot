import type { StoredMeal } from '@orot/storage';
import { MEAL_LIMITS } from '@orot/domain';
import { t } from '../i18n';
import { formatMealClock, partyLabel, slotLabel } from './dietFormat';
import { displayedMealPartySize } from './mealEdits';
import { mealCardMenuAccessibilityLabel } from './MealCardMenuPills';

/** Accessibility text keeps the whole card readable as one coherent control. */
export function mealCardAccessibilityLabel({
  meal,
  photos,
}: StoredMeal): string {
  const party = displayedMealPartySize(meal);
  const items = meal.menuItems
    .slice(0, MEAL_LIMITS.menuItemsPerMeal)
    .map(mealCardMenuAccessibilityLabel)
    .join('; ');
  return t('diet.card.accessibility', {
    slot: slotLabel(meal.slot),
    time: formatMealClock(meal.occurredAt, meal.utcOffsetMinutes),
    menu: items ? `, ${items}` : '',
    energy: '',
    party:
      party === null
        ? ''
        : `, ${t('diet.party.accessibility', { count: party })}`,
    count: photos.length,
  });
}
