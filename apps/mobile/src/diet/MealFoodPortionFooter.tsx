import { mealNutritionTotals, type MealMenuItem } from '@orot/domain';
import { StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { appTypography } from '../layout/appTypography';
import { mealFoodStyles } from './mealFoodStyles';
import { DietMacroTotals } from './DietMacroTotals';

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
  onSave(): void;
}) {
  return (
    <View style={styles.footer} testID="diet-food-portion-action">
      <View
        accessible
        accessibilityLabel={spoken}
        accessibilityLiveRegion="polite"
        style={styles.summary}
      >
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          <Text style={mealFoodStyles.secondary}>
            {t('diet.food.amountToSave')}
          </Text>
          <Text style={appTypography.title3} testID="diet-food-personal-amount">
            {personal}
          </Text>
        </View>
      </View>
      {invalid ? (
        <Text accessibilityRole="alert" style={mealFoodStyles.error}>
          {t('diet.food.portionInvalid')}
        </Text>
      ) : null}
      <AppButton busy={saving} onPress={onSave} title={t('diet.food.save')} />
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
    <View style={styles.preview} testID="diet-food-portion-nutrients">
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
  preview: { alignSelf: 'stretch', minWidth: 0 },
  footer: {
    alignSelf: 'center',
    width: '100%',
    maxWidth: 560,
    paddingHorizontal: appSpacing.lg,
    paddingVertical: appSpacing.md,
    gap: appSpacing.sm,
  },
  summary: {
    backgroundColor: appColors.surface,
    borderRadius: appRadii.card,
    alignItems: 'baseline',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: appSpacing.md,
    justifyContent: 'space-between',
    padding: appSpacing.md,
  },
});
