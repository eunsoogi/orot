import type { MealMenuItem, MealNutritionTotals } from '@orot/domain';
import { StyleSheet, View } from 'react-native';
import { AppText as Text } from '../layout/AppText';
import { appSpacing } from '../layout/appSpacing';
import { t } from '../i18n';
import {
  DietMenuNutrition,
  DietNutritionSummary,
  dietMenuMacroRows,
  dietNutrientSummary,
} from './DietNutritionSummary';
import { MealMenuAiBadge, mealMenuAiChip } from './MealMenuAiBadge';
import { mealCardStyles } from './mealCardStyles';

/** The card groups its descendants into one button; its label uses exactly the rendered projection. */
export function projectMealCardMenu(items: readonly MealMenuItem[]) {
  return items.map(item => ({ item, rows: dietMenuMacroRows(item) }));
}

export function mealCardMenuAccessibilityLabel({
  item,
  rows,
}: ReturnType<typeof projectMealCardMenu>[number]) {
  return [
    item.nameSource === 'ai'
      ? t('diet.menu.aiItem', { name: item.name })
      : item.name,
    t('diet.food.portionCount', { portion: item.portion }),
    ...rows.map(({ label, spoken }) => `${label} ${spoken}`),
  ].join(', ');
}

/** Names, their eaten amounts, and the whole meal's total stay distinct. */
export function MealCardMenuNutrition({
  items,
  totals,
}: {
  readonly items: ReturnType<typeof projectMealCardMenu>;
  readonly totals: MealNutritionTotals | null;
}) {
  if (!totals) return null;
  return (
    <View style={styles.list}>
      {items.map(({ item, rows }, index) => (
        <View key={`${item.name}-${index}`} style={styles.item}>
          <View
            style={[
              mealCardStyles.chip,
              item.nameSource === 'ai'
                ? [mealCardStyles.aiChip, mealMenuAiChip]
                : null,
            ]}
            testID={item.nameSource === 'ai' ? 'diet-card-menu-ai' : undefined}
          >
            {item.nameSource === 'ai' ? (
              <MealMenuAiBadge label={false} />
            ) : null}
            <Text style={mealCardStyles.chipText}>{item.name}</Text>
          </View>
          <DietMenuNutrition
            item={item}
            rows={rows}
            testID={`diet-list-menu-nutrition-${index}`}
          />
        </View>
      ))}
      <Text style={mealCardStyles.chipText}>
        {dietNutrientSummary('energyKcal', totals.energyKcal)}
      </Text>
      <DietNutritionSummary compact scope="meal" totals={totals} />
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: appSpacing.sm },
  item: { alignItems: 'flex-start', gap: appSpacing.xs },
});
