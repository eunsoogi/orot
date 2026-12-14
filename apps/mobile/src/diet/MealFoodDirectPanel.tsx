import {
  MEAL_LIMITS,
  MEAL_NUTRIENT_KEYS,
  type CustomFood,
  type MealNutrientKey,
} from '@orot/domain';
import { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { appSpacing } from '../layout/appSpacing';
import { appTypography } from '../layout/appTypography';
import { MealFoodInlineNumber } from './MealFoodInlineNumber';
import { mealFoodUnitLabel } from './mealFoodDisplay';
import { manualFoodEntry, type ManualFoodFields } from './mealFoodManualEntry';
import { mealFoodStyles as styles } from './mealFoodStyles';

const firstNutrients = MEAL_NUTRIENT_KEYS.slice(0, 4);

export function MealFoodDirectPanel({
  name,
  original,
  editingSnapshot = false,
  id,
  saving,
  onSave,
  onRemove,
}: {
  name: string;
  original?: CustomFood;
  editingSnapshot?: boolean;
  id: string;
  saving: boolean;
  onSave(food: CustomFood, keep: boolean): void;
  onRemove?(): void;
}) {
  const [fields, setFields] = useState<ManualFoodFields>(() => ({
    name,
    servingLabel: original?.servingLabel ?? t('diet.food.servingDefault'),
    servingAmount:
      original?.servingAmount == null ? '' : String(original.servingAmount),
    servingUnit: original?.servingUnit ?? 'g',
    nutrients: Object.fromEntries(
      MEAL_NUTRIENT_KEYS.map(key => [
        key,
        original?.nutrients[key] == null ? '' : String(original.nutrients[key]),
      ]),
    ),
  }));
  const [expanded, setExpanded] = useState(false);
  const [keep, setKeep] = useState(true);
  const [attempted, setAttempted] = useState(false);
  const value = manualFoodEntry(fields, id, new Date().toISOString(), original);

  function input(
    label: string,
    text: string,
    change: (next: string) => void,
    maxLength: number,
    decimal = false,
  ) {
    if (decimal) {
      return (
        <MealFoodInlineNumber
          key={label}
          label={label}
          value={text}
          saving={saving}
          onChangeText={change}
        />
      );
    }
    return (
      <View key={label}>
        <Text style={appTypography.subheadStrong}>{label}</Text>
        <TextInput
          accessibilityLabel={label}
          editable={!saving}
          style={styles.input}
          value={text}
          onChangeText={change}
          maxLength={maxLength}
        />
      </View>
    );
  }

  function nutrientInput(key: MealNutrientKey) {
    const unit =
      key === 'energyKcal' ? 'kcal' : key.endsWith('Mg') ? 'mg' : 'g';
    return input(
      `${t(`diet.nutrition.${key}`)} (${unit})`,
      fields.nutrients[key] ?? '',
      next =>
        setFields(previous => ({
          ...previous,
          nutrients: { ...previous.nutrients, [key]: next },
        })),
      12,
      true,
    );
  }

  return (
    <>
      {editingSnapshot || original ? (
        <Text accessibilityRole="header" style={appTypography.title3}>
          {t(
            editingSnapshot
              ? 'diet.food.editNutrition'
              : 'diet.food.editCustom',
          )}
        </Text>
      ) : null}
      {input(
        t('diet.food.name'),
        fields.name,
        next => setFields(previous => ({ ...previous, name: next })),
        MEAL_LIMITS.menuNameLength,
      )}
      {!original && !editingSnapshot ? (
        <Text style={styles.secondary}>
          {t('diet.food.directOptionalDetails')}
        </Text>
      ) : null}
      <View style={manualStyles.group}>
        {input(
          t('diet.food.servingLabel'),
          fields.servingLabel,
          next => setFields(previous => ({ ...previous, servingLabel: next })),
          30,
        )}
        {input(
          t('diet.food.servingWeight'),
          fields.servingAmount,
          next => setFields(previous => ({ ...previous, servingAmount: next })),
          12,
          true,
        )}
        <View style={styles.wrap}>
          {(['g', 'ml'] as const).map(unit => (
            <AppButton
              accessibilityState={{ selected: fields.servingUnit === unit }}
              disabled={saving}
              key={unit}
              onPress={() =>
                setFields(previous => ({ ...previous, servingUnit: unit }))
              }
              title={mealFoodUnitLabel(unit)}
              variant={fields.servingUnit === unit ? 'primary' : 'secondary'}
            />
          ))}
        </View>
      </View>
      <View style={manualStyles.group}>
        {firstNutrients.map(nutrientInput)}
        <AppButton
          accessibilityState={{ expanded }}
          onPress={() => setExpanded(previous => !previous)}
          title={t(
            expanded ? 'diet.food.fewerNutrients' : 'diet.food.extraNutrients',
          )}
          variant="text"
        />
        {expanded ? MEAL_NUTRIENT_KEYS.slice(4).map(nutrientInput) : null}
      </View>
      {value?.inconsistent ? (
        <Text style={styles.secondary}>{t('diet.food.verifyValues')}</Text>
      ) : null}
      {!value && attempted ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {t('diet.food.invalid')}
        </Text>
      ) : null}
      {!original ? (
        <View style={styles.wrap}>
          <AppButton
            accessibilityState={{ selected: keep }}
            disabled={saving}
            onPress={() => setKeep(true)}
            title={t('diet.food.keepCustom')}
            variant={keep ? 'secondary' : 'text'}
          />
          <AppButton
            accessibilityState={{ selected: !keep }}
            disabled={saving}
            onPress={() => setKeep(false)}
            title={t('diet.food.thisMealOnly')}
            variant={keep ? 'text' : 'secondary'}
          />
        </View>
      ) : null}
      <AppButton
        busy={saving}
        onPress={() => {
          setAttempted(true);
          if (value) onSave(value.food, keep);
        }}
        title={t('diet.food.save')}
      />
      {onRemove ? (
        <AppButton
          disabled={saving}
          onPress={onRemove}
          title={t('diet.food.removeCustom')}
          variant="destructive"
        />
      ) : null}
    </>
  );
}

const manualStyles = StyleSheet.create({
  group: { gap: appSpacing.sm, marginTop: appSpacing.md },
});
