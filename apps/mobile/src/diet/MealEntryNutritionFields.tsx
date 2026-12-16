import { MEAL_LIMITS, type MealNutrientKey } from '@orot/domain';
import { StyleSheet, TextInput, View, useWindowDimensions } from 'react-native';
import { t } from '../i18n';
import { AppText } from '../layout/AppText';
import { appSpacing } from '../layout/appSpacing';
import { appTypography } from '../layout/appTypography';
import { MealFoodInlineNumber } from './MealFoodInlineNumber';
import { MealFoodUnitDial } from './MealFoodUnitDial';
import { mealFoodUnitLabel } from './mealFoodDisplay';
import type { MealFoodAmountUnit } from './mealFoodPortion';
import { mealFoodStyles } from './mealFoodStyles';

export function MealEntryNameField({
  value,
  disabled,
  onChange,
}: {
  value: string;
  disabled: boolean;
  onChange(text: string): void;
}) {
  const label = t('diet.food.name');
  return (
    <View style={styles.group}>
      <AppText style={appTypography.subheadStrong}>{label}</AppText>
      <TextInput
        accessibilityLabel={label}
        editable={!disabled}
        style={mealFoodStyles.input}
        value={value}
        onChangeText={onChange}
        maxLength={MEAL_LIMITS.menuNameLength}
      />
    </View>
  );
}

/** Name and amount are distinct from the consumed portion. No unit conversion occurs here. */
export function MealEntryBasisField({
  quantity,
  unit,
  disabled,
  changeQuantity,
  changeUnit,
  testID,
}: {
  quantity: string;
  unit: MealFoodAmountUnit;
  disabled: boolean;
  changeQuantity(text: string): void;
  changeUnit(unit: MealFoodAmountUnit): void;
  testID: string;
}) {
  const label = t('diet.food.basis');
  return (
    <View style={styles.group}>
      <AppText style={appTypography.subheadStrong}>{label}</AppText>
      <View style={styles.amount} testID={testID}>
        <View style={styles.amountInput}>
          <MealFoodInlineNumber
            label={label}
            value={quantity}
            saving={disabled}
            onChangeText={changeQuantity}
          />
        </View>
        <MealFoodUnitDial
          options={[
            { value: 'portion', label: t('diet.food.unitServings') },
            { value: 'g', label: mealFoodUnitLabel('g') },
            { value: 'ml', label: mealFoodUnitLabel('ml') },
          ]}
          value={unit === 'servings' ? 'portion' : unit}
          disabled={disabled}
          onChange={next => changeUnit(next === 'portion' ? 'servings' : next)}
        />
      </View>
    </View>
  );
}

/** Allow larger Dynamic Type labels to use a full-width input without clipping. */
export function MealEntryNutrientFields({
  keys,
  values,
  disabled,
  onChange,
}: {
  keys: readonly MealNutrientKey[];
  values: Partial<Record<MealNutrientKey, string>>;
  disabled: boolean;
  onChange(key: MealNutrientKey, text: string): void;
}) {
  const { fontScale } = useWindowDimensions();
  return (
    <View style={styles.nutrients}>
      {keys.map(key => {
        const unit =
          key === 'energyKcal' ? 'kcal' : key.endsWith('Mg') ? 'mg' : 'g';
        const label = `${t(`diet.nutrition.${key}`)} (${unit})`;
        return (
          <View
            key={key}
            style={[styles.nutrient, fontScale >= 1.5 && styles.fullWidth]}
          >
            <MealEntryNutrientInput
              label={label}
              disabled={disabled}
              value={values[key] ?? ''}
              onChangeText={text => onChange(key, text)}
            />
          </View>
        );
      })}
    </View>
  );
}

/** Keep numeric entry, limits and assistive labels shared with the saved-food form. */
export function MealEntryNutrientInput({
  label,
  disabled,
  value,
  onChangeText,
}: {
  label: string;
  disabled: boolean;
  value: string;
  onChangeText(value: string): void;
}) {
  return (
    <>
      <AppText style={appTypography.subhead}>{label}</AppText>
      <TextInput
        accessibilityLabel={label}
        editable={!disabled}
        keyboardType="decimal-pad"
        maxLength={12}
        style={mealFoodStyles.input}
        value={value}
        onChangeText={onChangeText}
      />
    </>
  );
}

const styles = StyleSheet.create({
  group: { gap: appSpacing.sm },
  amount: { flexDirection: 'row', alignItems: 'center', gap: appSpacing.sm },
  amountInput: { flex: 1, minWidth: 0 },
  nutrients: { flexDirection: 'row', flexWrap: 'wrap', gap: appSpacing.sm },
  nutrient: { flexBasis: '45%', flexGrow: 1, gap: appSpacing.xs, minWidth: 0 },
  fullWidth: { flexBasis: '100%' },
});
