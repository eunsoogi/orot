import type { MealMenuItem } from '@orot/domain';
import { useState } from 'react';
import { TextInput, View } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appTypography } from '../layout/appTypography';
import {
  mealFoodEnergyLabel,
  mealFoodServingLabel,
  mealFoodSourceLabel,
  mealFoodUnitLabel,
} from './mealFoodDisplay';
import {
  directMealPortion,
  measuredMealPortion,
  sharedMealPortion,
} from './mealFoodPortion';
import { mealFoodStyles as styles } from './mealFoodStyles';
import { MealFoodSourceDetail } from './MealFoodSourceDetail';

const presets = [
  [0.25, '¼'],
  [0.5, '½'],
  [1, '1'],
  [1.5, '1½'],
  [2, '2'],
] as const;
type Mode = 'portion' | 'measured' | 'shared';

export function MealFoodPortionPanel({
  item,
  partySize,
  sourceDetail,
  onSave,
  onEditNutrition,
  saving,
}: {
  item: MealMenuItem;
  partySize: number | null;
  sourceDetail?: string;
  onSave(item: MealMenuItem): void;
  onEditNutrition?(): void;
  saving: boolean;
}) {
  const [mode, setMode] = useState<Mode>(
    item.sharePeople === null ? 'portion' : 'shared',
  );
  const [portion, setPortion] = useState(String(item.portion));
  const [amount, setAmount] = useState('');
  const [total, setTotal] = useState(String(item.shareTotal ?? 1));
  const [people, setPeople] = useState(
    String(item.sharePeople ?? partySize ?? ''),
  );
  const [attempted, setAttempted] = useState(false);
  const unit = item.servingAmount === null ? null : item.servingUnit;
  const next =
    mode === 'shared'
      ? sharedMealPortion(Number(total), Number(people))
      : mode === 'measured' && unit
        ? measuredMealPortion(item, Number(amount), unit)
        : directMealPortion(Number(portion));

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
      <Text
        style={styles.secondary}
      >{`${mealFoodServingLabel(item)} · ${mealFoodSourceLabel(item.nutritionSource)}`}</Text>
      {sourceDetail ? (
        <Text style={styles.secondary}>{sourceDetail}</Text>
      ) : (
        <MealFoodSourceDetail item={item} />
      )}
      <Text accessibilityRole="header" style={appTypography.subheadStrong}>
        {t('diet.food.portion')}
      </Text>
      <View style={styles.wrap}>
        {presets.map(([value, label]) => (
          <AppButton
            key={value}
            disabled={saving}
            title={label}
            accessibilityLabel={t('diet.food.portionCount', { portion: value })}
            accessibilityState={{
              selected: mode === 'portion' && Number(portion) === value,
            }}
            onPress={() => {
              setMode('portion');
              setPortion(String(value));
            }}
            variant="secondary"
          />
        ))}
      </View>
      {input(
        portion,
        text => {
          setMode('portion');
          setPortion(text);
        },
        t('diet.food.portionRange'),
      )}
      {unit
        ? input(
            amount,
            text => {
              setMode('measured');
              setAmount(text);
            },
            t('diet.food.measuredAmount', { unit: mealFoodUnitLabel(unit) }),
          )
        : null}
      <AppButton
        disabled={saving}
        title={t('diet.food.share')}
        variant="secondary"
        accessibilityState={{ expanded: mode === 'shared' }}
        onPress={() => setMode(mode === 'shared' ? 'portion' : 'shared')}
      />
      {mode === 'shared' ? (
        <>
          {input(total, setTotal, t('diet.food.shareTotal'))}
          {input(people, setPeople, t('diet.food.sharePeople'), true)}
        </>
      ) : null}
      {next ? (
        <Text style={appTypography.body}>
          {`${t('diet.food.portionCount', { portion: next.portion })} · ${mealFoodEnergyLabel({ ...item, ...next })}`}
        </Text>
      ) : attempted ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {t('diet.food.portionInvalid')}
        </Text>
      ) : null}
      <AppButton
        busy={saving}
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
          variant="secondary"
        />
      ) : null}
    </>
  );
}
