import type { MealNutrientKey } from '@orot/domain';
import type { ReactNode } from 'react';
import { View } from 'react-native';
import { t } from '../i18n';
import { AppText } from '../layout/AppText';
import { appTypography } from '../layout/appTypography';
import { DietMacroTotals } from './DietMacroTotals';
import { MealEntryNutrientInput } from './MealEntryNutritionFields';
import { MealFoodAmountField } from './MealFoodAmountField';
import { mealFoodUnitLabel } from './mealFoodDisplay';
import type { MealFoodAmountUnit } from './mealFoodPortion';
import { portionStyles } from './mealFoodPortionStyles';

/** Edit the saved nutrition basis using the same cards and metric cells as
 * the parent portion, without confusing these inputs with consumed totals. */
export function MealFoodSnapshotNutritionFields({
  quantity,
  unit,
  nutrients,
  disabled,
  changeQuantity,
  changeUnit,
  changeNutrient,
  children,
}: {
  quantity: string;
  unit: MealFoodAmountUnit;
  nutrients: Partial<Record<MealNutrientKey, string>>;
  disabled: boolean;
  changeQuantity(quantity: string): void;
  changeUnit(unit: MealFoodAmountUnit): void;
  changeNutrient(key: MealNutrientKey, text: string): void;
  children?: ReactNode;
}) {
  const label = t('diet.food.amountSection');
  return (
    <>
      <View style={portionStyles.card} testID="diet-food-nutrition-basis">
        <AppText accessibilityRole="header" style={appTypography.headline}>
          {label}
        </AppText>
        <MealFoodAmountField
          label={label}
          value={quantity}
          amountDisabled={disabled}
          onChangeText={changeQuantity}
          unit={unit === 'servings' ? 'portion' : unit}
          unitOptions={[
            { value: 'portion', label: t('diet.food.unitServings') },
            { value: 'g', label: mealFoodUnitLabel('g') },
            { value: 'ml', label: mealFoodUnitLabel('ml') },
          ]}
          unitDisabled={disabled}
          onUnitChange={next =>
            changeUnit(next === 'portion' ? 'servings' : next)
          }
          testIDPrefix="diet-food-snapshot"
        />
      </View>
      <View style={portionStyles.card} testID="diet-food-snapshot-nutrients">
        <AppText accessibilityRole="header" style={appTypography.headline}>
          {t('diet.food.optionalNutrition')}
        </AppText>
        <DietMacroTotals
          totals={null}
          testIDPrefix="diet-food-snapshot-macro"
          showEnergy
          showSodium
          renderEditValue={(key, fieldUnit) => (
            <MealEntryNutrientInput
              label={`${t(`diet.nutrition.${key}`)} (${fieldUnit})`}
              value={nutrients[key] ?? ''}
              disabled={disabled}
              onChangeText={text => changeNutrient(key, text)}
            />
          )}
        />
        {children}
      </View>
    </>
  );
}
