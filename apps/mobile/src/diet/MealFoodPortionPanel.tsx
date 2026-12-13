import type { MealMenuItem } from '@orot/domain';
import { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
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
import { mealFoodStyles as styles } from './mealFoodStyles';

const presets = [
  [0.25, '¼'],
  [0.5, '½'],
  [1, '1'],
  [1.5, '1½'],
  [2, '2'],
] as const;
type DirectMode = 'portion' | 'measured';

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
  // Keep the last non-shared method so closing the calculation restores it.
  const [directMode, setDirectMode] = useState<DirectMode>('portion');
  const [sharing, setSharing] = useState(item.sharePeople !== null);
  const [portion, setPortion] = useState(String(item.portion));
  const [amount, setAmount] = useState('');
  const [total, setTotal] = useState(String(item.shareTotal ?? 1));
  const [people, setPeople] = useState(
    String(item.sharePeople ?? partySize ?? ''),
  );
  const [attempted, setAttempted] = useState(false);
  const unit = item.servingAmount === null ? null : item.servingUnit;
  const measured = directMode === 'measured' && unit !== null;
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

  function input(
    value: string,
    onChangeText: (text: string) => void,
    label: string,
    numeric = false,
  ) {
    return (
      <View>
        <Text style={styles.secondary}>{label}</Text>
        <TextInput
          accessibilityLabel={label}
          editable={!saving}
          keyboardType={numeric ? 'number-pad' : 'decimal-pad'}
          maxLength={12}
          onChangeText={onChangeText}
          placeholderTextColor={appColors.secondary}
          style={styles.input}
          value={value}
        />
      </View>
    );
  }

  return (
    <>
      <Text accessibilityRole="header" style={appTypography.title3}>
        {item.name}
      </Text>
      <Text accessibilityRole="header" style={appTypography.subheadStrong}>
        {t('diet.food.portion')}
      </Text>
      {!sharing && unit ? (
        <View style={[styles.wrap, portionStyles.actions]}>
          {(['portion', 'measured'] as const).map(mode => (
            <AppButton
              key={mode}
              accessibilityState={{ selected: directMode === mode }}
              disabled={saving}
              onPress={() => setDirectMode(mode)}
              size="compact"
              title={t(
                mode === 'portion'
                  ? 'diet.food.methodPortion'
                  : 'diet.food.methodMeasured',
              )}
              variant={directMode === mode ? 'primary' : 'secondary'}
            />
          ))}
        </View>
      ) : null}
      {!sharing && !measured ? (
        <>
          <View style={[styles.wrap, portionStyles.actions]}>
            {presets.map(([value, label]) => {
              const selected = Number(portion) === value;
              return (
                <AppButton
                  key={value}
                  disabled={saving}
                  title={label}
                  accessibilityLabel={t('diet.food.portionCount', {
                    portion: value,
                  })}
                  accessibilityState={{ selected }}
                  onPress={() => setPortion(String(value))}
                  size="compact"
                  variant={selected ? 'primary' : 'secondary'}
                />
              );
            })}
          </View>
          {input(portion, setPortion, t('diet.food.portionRange'))}
        </>
      ) : null}
      {!sharing && measured ? (
        <>
          <Text style={styles.secondary}>{mealFoodServingLabel(item)}</Text>
          {input(
            amount,
            setAmount,
            t('diet.food.measuredAmount', { unit: mealFoodUnitLabel(unit) }),
          )}
        </>
      ) : null}
      <View style={[styles.wrap, portionStyles.actions]}>
        <AppButton
          disabled={saving}
          title={t('diet.food.share')}
          variant={sharing ? 'primary' : 'secondary'}
          size="compact"
          accessibilityState={{ expanded: sharing }}
          onPress={() => setSharing(current => !current)}
        />
      </View>
      {sharing ? (
        <View style={portionStyles.shared}>
          {input(total, setTotal, t('diet.food.shareTotal'))}
          {input(people, setPeople, t('diet.food.sharePeople'), true)}
        </View>
      ) : null}
      <Text
        accessibilityLabel={preview(true)}
        accessibilityLiveRegion="polite"
        style={appTypography.body}
      >
        {preview(false)}
      </Text>
      {!next && attempted ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {t('diet.food.portionInvalid')}
        </Text>
      ) : null}
      <View style={[styles.wrap, portionStyles.actions]}>
        <AppButton
          busy={saving}
          size="compact"
          onPress={() => {
            setAttempted(true);
            if (next) onSave({ ...item, ...next });
          }}
          title={t('diet.food.save')}
        />
        {onEditNutrition ? (
          <AppButton
            disabled={saving}
            onPress={onEditNutrition}
            title={t('diet.food.editNutrition')}
            size="compact"
            variant="secondary"
          />
        ) : null}
      </View>
    </>
  );
}

const portionStyles = StyleSheet.create({
  actions: { alignItems: 'flex-start' },
  shared: { gap: appSpacing.sm },
});
