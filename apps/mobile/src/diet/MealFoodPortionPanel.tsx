import type { MealMenuItem } from '@orot/domain';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, View } from 'react-native';
import { t } from '../i18n';
import { DietEditorEdgeScrollView } from './DietEditorEdgeScrollView';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { portionStyles } from './mealFoodPortionStyles';
import { appTypography } from '../layout/appTypography';
import {
  mealFoodEnergyLabel,
  mealFoodServingLabel,
  mealFoodUnitLabel,
} from './mealFoodDisplay';
import {
  directMealPortion,
  measuredMealPortion,
  sharedMealPortion,
} from './mealFoodPortion';
import { DietMenuNutrition } from './DietNutritionSummary';
import { MealFoodInlineNumber } from './MealFoodInlineNumber';
import { MealFoodPortionFooter } from './MealFoodPortionFooter';
import { mealFoodStyles as styles } from './mealFoodStyles';

const presets = [
  [0.25, '¼'],
  [0.5, '½'],
  [1, '1'],
  [1.5, '1½'],
  [2, '2'],
] as const;
type QuantityMethod = 'portion' | 'measured' | 'shared';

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
  const [quantityMethod, setQuantityMethod] = useState<QuantityMethod>(
    item.sharePeople !== null ? 'shared' : 'portion',
  );
  const sharing = quantityMethod === 'shared';
  const [portion, setPortion] = useState(String(item.portion));
  const [amount, setAmount] = useState(() =>
    item.servingAmount !== null && item.servingUnit !== null
      ? String(Number((item.servingAmount * item.portion).toFixed(3)))
      : '',
  );
  const [total, setTotal] = useState(String(item.shareTotal ?? 1));
  const [people, setPeople] = useState(
    String(item.sharePeople ?? partySize ?? ''),
  );
  const [attempted, setAttempted] = useState(false);
  const unit = item.servingAmount === null ? null : item.servingUnit;
  const measured = quantityMethod === 'measured' && unit !== null;
  const next = sharing
    ? sharedMealPortion(Number(total), Number(people))
    : measured
      ? measuredMealPortion(item, Number(amount), unit)
      : directMealPortion(Number(portion));
  const method = sharing
    ? t('diet.food.share')
    : measured
      ? t('diet.food.methodMeasured')
      : t('diet.food.methodPortion');
  const activeMethod = t('diet.food.activeMethod', { method });
  const preview = (spoken: boolean) => {
    if (!next) return activeMethod;
    const count = t('diet.food.portionCount', { portion: next.portion });
    const energy = mealFoodEnergyLabel({ ...item, ...next }, spoken);
    const summary = t('diet.food.savedPortion', { count });
    if (sharing || !measured) return `${activeMethod} · ${summary} · ${energy}`;
    const amountUnit = spoken
      ? t(unit === 'ml' ? 'diet.food.unitMilliliters' : 'diet.food.unitGrams')
      : mealFoodUnitLabel(unit);
    const eaten = t('diet.food.eatenAmount', { amount, unit: amountUnit });
    return `${activeMethod} · ${eaten} · ${count} · ${energy}`;
  };

  const personal = next
    ? t('diet.food.portionCount', { portion: next.portion })
    : '—';
  const energy = next ? mealFoodEnergyLabel({ ...item, ...next }) : '—';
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
          <Text style={styles.secondary}>{mealFoodServingLabel(item)}</Text>
        </View>
        <View style={portionStyles.group} testID="diet-food-quantity-controls">
          <Text accessibilityRole="header" style={appTypography.subheadStrong}>
            {t('diet.food.portion')}
          </Text>
          <View style={portionStyles.presets}>
            {presets.map(([value, label]) => {
              const selected =
                quantityMethod === 'portion' && Number(portion) === value;
              return (
                <AppButton
                  key={value}
                  accessibilityLabel={t('diet.food.portionCount', {
                    portion: value,
                  })}
                  accessibilityState={{ selected }}
                  disabled={saving}
                  onPress={() => {
                    setPortion(String(value));
                    setQuantityMethod('portion');
                  }}
                  size="compact"
                  title={label}
                  variant={selected ? 'primary' : 'secondary'}
                />
              );
            })}
          </View>
          <View style={portionStyles.quietFields}>
            <MealFoodInlineNumber
              value={portion}
              label={t('diet.food.portionRange')}
              saving={saving}
              onChangeText={value => {
                setPortion(value);
                setQuantityMethod('portion');
              }}
            />
            {unit !== null ? (
              <MealFoodInlineNumber
                value={amount}
                label={t('diet.food.measuredAmount', {
                  unit: mealFoodUnitLabel(unit),
                })}
                saving={saving}
                onChangeText={value => {
                  setAmount(value);
                  setQuantityMethod('measured');
                }}
              />
            ) : null}
          </View>
          <View style={portionStyles.group}>
            <Text style={styles.secondary}>{t('diet.food.share')}</Text>
            <View style={portionStyles.fieldPair}>
              <MealFoodInlineNumber
                value={total}
                label={t('diet.food.shareTotal')}
                saving={saving}
                paired
                onChangeText={value => {
                  setTotal(value);
                  setQuantityMethod('shared');
                }}
              />
              <MealFoodInlineNumber
                value={people}
                label={t('diet.food.sharePeople')}
                saving={saving}
                paired
                integer
                onChangeText={value => {
                  setPeople(value);
                  setQuantityMethod('shared');
                }}
              />
            </View>
          </View>
          <Text style={styles.secondary}>{activeMethod}</Text>
        </View>
        {next ? (
          <DietMenuNutrition
            item={{ ...item, ...next }}
            testID="diet-food-portion-nutrients"
          />
        ) : null}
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
        energy={energy}
        spoken={preview(true)}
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
