import type { MealMenuItem } from '@orot/domain';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, View } from 'react-native';
import { t } from '../i18n';
import { DietEditorEdgeScrollView } from './DietEditorEdgeScrollView';
import { AppButton } from '../layout/AppButton';
import { SectionGlassSelector } from '../layout/SectionGlassSelector';
import { AppText as Text } from '../layout/AppText';
import { portionStyles } from './mealFoodPortionStyles';
import { appTypography } from '../layout/appTypography';
import { mealFoodServingLabel, mealFoodUnitLabel } from './mealFoodDisplay';
import {
  calculateMealFoodAmount,
  displayMealFoodAmount,
  mealFoodAmountUnits,
  type MealFoodAmountDraft,
  type MealFoodAmountUnit,
} from './mealFoodPortion';
import { MealFoodInlineNumber } from './MealFoodInlineNumber';
import {
  MealFoodPortionFooter,
  MealFoodPortionNutritionPreview,
} from './MealFoodPortionFooter';
import { mealFoodStyles as styles } from './mealFoodStyles';

const presets = [
  [0.25, '¼'],
  [0.5, '½'],
  [1, '1'],
  [1.5, '1½'],
  [2, '2'],
] as const;

export function MealFoodPortionPanel({
  item,
  partySize,
  onSave,
  onEditNutrition,
  saving,
}: {
  item: MealMenuItem;
  partySize: number | null;
  onSave(item: MealMenuItem): void;
  onEditNutrition?(): void;
  saving: boolean;
}) {
  const [unit, setUnit] = useState<MealFoodAmountUnit>('servings');
  const [amount, setAmount] = useState<MealFoodAmountDraft>(() => ({
    text: String(
      item.sharePeople && item.sharePeople > 1
        ? (item.shareTotal ?? item.portion)
        : item.portion,
    ),
    unit: 'servings',
  }));
  const [people, setPeople] = useState(String(item.sharePeople ?? 1));
  const [attempted, setAttempted] = useState(false);
  const units = mealFoodAmountUnits(item);
  const unitLabel = (value: MealFoodAmountUnit) =>
    value === 'servings'
      ? t('diet.food.unitServings')
      : mealFoodUnitLabel(value);
  const sharePeople = /^\d+$/.test(people.trim()) ? Number(people) : NaN;
  const sharing = sharePeople > 1;
  const next = calculateMealFoodAmount(
    item,
    amount,
    sharePeople === 1 ? null : sharePeople,
  );
  const personal = next
    ? t('diet.food.portionCount', { portion: next.portion })
    : '—';
  const amountLabel = t(
    sharing ? 'diet.food.sharedAmount' : 'diet.food.portion',
  );
  const spokenUnit =
    unit === 'servings'
      ? unitLabel(unit)
      : t(unit === 'ml' ? 'diet.food.unitMilliliters' : 'diet.food.unitGrams');
  const entered = displayMealFoodAmount(item, amount, unit);
  const selectedPreset = Number(
    displayMealFoodAmount(item, amount, 'servings'),
  );
  const preview = [
    amountLabel,
    entered,
    spokenUnit,
    sharing
      ? t('diet.food.peopleCount', { people: sharePeople })
      : sharePeople === 1
        ? t('diet.food.eatAlone')
        : '',
    next ? t('diet.food.savedPortion', { count: personal }) : '',
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <KeyboardAvoidingView
      style={portionStyles.surface}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <DietEditorEdgeScrollView
        keyboardShouldPersistTaps="handled"
        style={portionStyles.scroll}
        contentContainerStyle={portionStyles.content}
      >
        <View style={portionStyles.group}>
          <Text accessibilityRole="header" style={appTypography.title3}>
            {item.name}
          </Text>
        </View>
        <View style={portionStyles.group} testID="diet-food-quantity-controls">
          <Text accessibilityRole="header" style={appTypography.headline}>
            {amountLabel}
          </Text>
          <View style={portionStyles.amountLine}>
            <View style={portionStyles.amountInput}>
              <MealFoodInlineNumber
                label={amountLabel}
                hideLabel
                value={entered}
                saving={saving}
                onChangeText={text => setAmount({ text, unit })}
              />
            </View>
            <SectionGlassSelector
              disabled={saving}
              glassTestID="diet-food-amount-unit-glass"
              layout="intrinsic"
              role="radio"
              onSelect={setUnit}
              optionTestID={value => `diet-food-amount-unit-${value}`}
              options={units.map(id => ({ id, title: unitLabel(id) }))}
              selected={unit}
            />
          </View>
          {units.length > 1 ? (
            <Text style={styles.secondary}>
              {t('diet.food.servingEquivalence', {
                serving: mealFoodServingLabel(item),
              })}
            </Text>
          ) : null}
          <View style={portionStyles.presets}>
            {presets.map(([value, label]) => {
              const selected = selectedPreset === value;
              return (
                <AppButton
                  key={value}
                  accessibilityLabel={t('diet.food.portionCount', {
                    portion: value,
                  })}
                  accessibilityState={{ selected }}
                  disabled={saving}
                  onPress={() =>
                    setAmount({ text: String(value), unit: 'servings' })
                  }
                  size="compact"
                  title={label}
                  variant={selected ? 'primary' : 'secondary'}
                />
              );
            })}
          </View>
        </View>
        <View style={portionStyles.shareGroup}>
          <Text accessibilityRole="header" style={appTypography.subheadStrong}>
            {t('diet.food.shareGroup')}
          </Text>
          <View style={portionStyles.units}>
            <AppButton
              title={t('diet.food.eatAlone')}
              accessibilityState={{ selected: sharePeople === 1 }}
              disabled={saving}
              onPress={() => setPeople('1')}
              size="compact"
              variant={sharePeople === 1 ? 'primary' : 'secondary'}
            />
            {partySize != null && partySize > 1 ? (
              <AppButton
                title={t('diet.food.peopleCount', { people: partySize })}
                accessibilityState={{
                  selected: sharing && sharePeople === partySize,
                }}
                disabled={saving}
                onPress={() => setPeople(String(partySize))}
                size="compact"
                variant="secondary"
              />
            ) : null}
          </View>
          <MealFoodInlineNumber
            label={t('diet.food.sharePeople')}
            value={people}
            saving={saving}
            integer
            onChangeText={setPeople}
          />
        </View>
        <MealFoodPortionNutritionPreview
          previewItem={next ? { ...item, ...next } : null}
        />
        {onEditNutrition ? (
          <AppButton
            disabled={saving}
            onPress={onEditNutrition}
            title={t('diet.food.editNutrition')}
            size="compact"
            variant="text"
          />
        ) : null}
      </DietEditorEdgeScrollView>
      <MealFoodPortionFooter
        personal={personal}
        spoken={preview}
        invalid={!next && attempted}
        saving={saving}
        onSave={() => {
          setAttempted(true);
          if (next) onSave({ ...item, ...next });
        }}
      />
    </KeyboardAvoidingView>
  );
}
