import type { MealMenuItem } from '@orot/domain';
import { View } from 'react-native';
import { AppText as Text } from '../layout/AppText';
import { t } from '../i18n';
import { MealMenuAiBadge, mealMenuAiChip } from './MealMenuAiBadge';
import { mealFoodPortionLabel } from './mealFoodDisplay';
import { mealCardStyles } from './mealCardStyles';

export function mealCardMenuAccessibilityLabel(item: MealMenuItem) {
  return [
    item.nameSource === 'ai'
      ? t('diet.menu.aiItem', { name: item.name })
      : item.name,
    mealFoodPortionLabel(item, true),
  ].join(', ');
}

const pillTestIds = {
  party: 'diet-card-party',
  manual: 'diet-card-menu',
  ai: 'diet-card-menu-ai',
} as const;

/** Inline metadata shares one size; only emphasis colors and the AI marker vary. */
export function MealCardPill({
  children,
  kind,
}: {
  readonly children: string;
  readonly kind: 'party' | 'manual' | 'ai';
}) {
  return (
    <View
      style={[
        mealCardStyles.chip,
        kind === 'party' && mealCardStyles.partyChip,
        kind === 'ai' && mealMenuAiChip,
      ]}
      testID={pillTestIds[kind]}
    >
      {kind === 'ai' ? (
        <MealMenuAiBadge label={false} testID="diet-card-menu-ai-badge" />
      ) : null}
      <Text
        style={[
          mealCardStyles.chipText,
          kind === 'party' && mealCardStyles.partyChipText,
        ]}
      >
        {children}
      </Text>
    </View>
  );
}

/** Keep the menu and eaten portion together as pills in the card metadata row. */
export function MealCardMenuPills({
  items,
}: {
  readonly items: readonly MealMenuItem[];
}) {
  return items.map((item, index) => (
    <MealCardPill
      key={`${item.name}-${index}`}
      kind={item.nameSource === 'ai' ? 'ai' : 'manual'}
    >
      {`${item.name} ${mealFoodPortionLabel(item)}`}
    </MealCardPill>
  ));
}
