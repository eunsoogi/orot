import type { MealMenuItem } from '@orot/domain';
import { useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { MealFoodQuantityActions } from './MealFoodQuantityActions';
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
import { MealFoodPortionFooter } from './MealFoodPortionFooter';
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
  const [exact, setExact] = useState(false);
  const [sharing, setSharing] = useState(item.sharePeople !== null);
  const [portion, setPortion] = useState(String(item.portion));
  const [amount, setAmount] = useState('');
  const [total, setTotal] = useState(String(item.shareTotal ?? 1));
  const [people, setPeople] = useState(
    String(item.sharePeople ?? partySize ?? ''),
  );
  const [attempted, setAttempted] = useState(false);
  const unit = item.servingAmount === null ? null : item.servingUnit;
  const measured = exact && directMode === 'measured' && unit !== null;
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

  const personal = next
    ? t('diet.food.portionCount', { portion: next.portion })
    : '—';
  const energy = next ? mealFoodEnergyLabel({ ...item, ...next }) : '—';
  return (
    <KeyboardAvoidingView
      style={portionStyles.surface}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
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
          {!sharing && !exact ? (
            <View style={portionStyles.presets}>
              {presets.map(([value, label]) => (
                <AppButton
                  key={value}
                  accessibilityLabel={t('diet.food.portionCount', {
                    portion: value,
                  })}
                  accessibilityState={{ selected: Number(portion) === value }}
                  disabled={saving}
                  onPress={() => setPortion(String(value))}
                  size="compact"
                  title={label}
                  variant={Number(portion) === value ? 'primary' : 'secondary'}
                />
              ))}
            </View>
          ) : null}
          {exact && !sharing ? (
            <>
              {unit ? (
                <View style={styles.wrap}>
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
                      variant={directMode === mode ? 'secondary' : 'text'}
                    />
                  ))}
                </View>
              ) : null}
              {measured
                ? input(
                    amount,
                    setAmount,
                    t('diet.food.measuredAmount', {
                      unit: mealFoodUnitLabel(unit),
                    }),
                  )
                : input(portion, setPortion, t('diet.food.portionRange'))}
            </>
          ) : null}
          <MealFoodQuantityActions
            exact={exact}
            sharing={sharing}
            canMeasure={unit !== null}
            saving={saving}
            onPortion={() => {
              if (exact && measured && next) setPortion(String(next.portion));
              setDirectMode('portion');
              setExact(!exact);
            }}
            onMeasure={() => {
              setDirectMode('measured');
              setExact(true);
            }}
            onShare={() => setSharing(value => !value)}
          />
          {sharing ? (
            <View style={portionStyles.group}>
              {input(total, setTotal, t('diet.food.shareTotal'))}
              {input(people, setPeople, t('diet.food.sharePeople'), true)}
            </View>
          ) : null}
        </View>
        {onEditNutrition ? (
          <AppButton
            disabled={saving}
            onPress={onEditNutrition}
            title={t('diet.food.editNutrition')}
            size="compact"
            variant="text"
          />
        ) : null}
      </ScrollView>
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

const portionStyles = StyleSheet.create({
  surface: { flex: 1, minHeight: 0 },
  scroll: { flex: 1 },
  content: {
    alignSelf: 'center',
    width: '100%',
    maxWidth: 560,
    padding: appSpacing.lg,
    gap: appSpacing.lg,
  },
  group: { gap: appSpacing.sm },
  presets: { flexDirection: 'row', flexWrap: 'wrap', gap: appSpacing.xs },
});
