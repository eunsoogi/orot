import { mealNutritionTotals, type MealMenuItem } from '@orot/domain';
import { StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { appSpacing } from '../layout/appSpacing';
import { appTypography } from '../layout/appTypography';
import { mealFoodStyles } from './mealFoodStyles';
import { DietMacroTotals } from './DietMacroTotals';
import { portionStyles } from './mealFoodPortionStyles';

export function MealFoodPortionFooter({
  personal,
  spoken,
  invalid,
  saving,
  onSave,
}: {
  personal: string;
  spoken: string;
  invalid: boolean;
  saving: boolean;
  onSave?(): void;
}) {
  return (
    <View style={portionStyles.card} testID="diet-food-portion-action">
      <View
        accessible
        accessibilityLabel={spoken}
        accessibilityLiveRegion="polite"
      >
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={styles.summary}
        >
          <Text style={appTypography.headline}>
            {t('diet.food.amountToSave')}
          </Text>
          <Text style={styles.value} testID="diet-food-personal-amount">
            {personal}
          </Text>
        </View>
      </View>
      {invalid ? (
        <Text accessibilityRole="alert" style={mealFoodStyles.error}>
          {t('diet.food.portionInvalid')}
        </Text>
      ) : null}
      {onSave ? (
        <AppButton
          busy={saving}
          onPress={onSave}
          title={t('diet.food.save')}
          style={styles.save}
        />
      ) : null}
    </View>
  );
}

/** Measures the prospective eaten portion in the shared normal-size totals grid.
 * Place in scrollable content so large text never obscures amount or Save. */
export function MealFoodPortionNutritionPreview({
  previewItem,
}: {
  readonly previewItem: MealMenuItem | null;
}) {
  if (!previewItem) return null;
  return (
    <View style={portionStyles.card} testID="diet-food-portion-nutrients">
      <Text accessibilityRole="header" style={appTypography.headline}>
        {t('diet.nutrition.portionPreview')}
      </Text>
      <DietMacroTotals
        totals={mealNutritionTotals([previewItem])}
        testIDPrefix="diet-food-portion-macro"
        describeMissing
        showEnergy
        showSodium
        noteDetail="compact"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  save: { alignSelf: 'stretch' },
  value: { ...appTypography.body, flexShrink: 1, textAlign: 'right' },
  summary: {
    alignItems: 'baseline',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: appSpacing.md,
    justifyContent: 'space-between',
  },
});
