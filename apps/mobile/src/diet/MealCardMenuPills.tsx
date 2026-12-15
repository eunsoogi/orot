import type { MealMenuItem } from '@orot/domain';
import { View } from 'react-native';
import { AppText as Text } from '../layout/AppText';
import { t } from '../i18n';
import { MealMenuAiBadge, mealMenuAiChip } from './MealMenuAiBadge';
import { mealCardStyles } from './mealCardStyles';

export function mealCardMenuAccessibilityLabel(item: MealMenuItem) {
  return [
    item.nameSource === 'ai'
      ? t('diet.menu.aiItem', { name: item.name })
      : item.name,
    t('diet.food.portionCount', { portion: item.portion }),
  ].join(', ');
}

/** Keep the menu and eaten portion together as pills in the card metadata row. */
export function MealCardMenuPills({
  items,
}: {
  readonly items: readonly MealMenuItem[];
}) {
  return items.map((item, index) => (
    <View
      key={`${item.name}-${index}`}
      style={[
        mealCardStyles.chip,
        item.nameSource === 'ai' ? mealMenuAiChip : null,
      ]}
      testID={item.nameSource === 'ai' ? 'diet-card-menu-ai' : 'diet-card-menu'}
    >
      {item.nameSource === 'ai' ? (
        <MealMenuAiBadge label={false} testID="diet-card-menu-ai-badge" />
      ) : null}
      <Text style={mealCardStyles.chipText}>
        {item.name} · {t('diet.food.portionCount', { portion: item.portion })}
      </Text>
    </View>
  ));
}
