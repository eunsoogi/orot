import { effectiveMealPortion, type MealMenuItem } from '@orot/domain';
import { useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  View,
  useWindowDimensions,
} from 'react-native';
import { t } from '../i18n';
import { DietEditorEdgeScrollView } from './DietEditorEdgeScrollView';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { portionStyles } from './mealFoodPortionStyles';
import { appTypography } from '../layout/appTypography';
import { mealFoodUnitLabel } from './mealFoodDisplay';
import { MealFoodPortionChoice } from './MealFoodPortionChoice';
import { MealFoodUnitDial } from './MealFoodUnitDial';
import { MealFoodSharingChoices } from './MealFoodSharingChoices';
import {
  calculateMealFoodAmount,
  displayMealFoodAmount,
  mealFoodAmountUnits,
  measuredMealFoodPresets,
  type MealFoodAmountDraft,
  type MealFoodAmountUnit,
} from './mealFoodPortion';
import { MealFoodInlineNumber } from './MealFoodInlineNumber';
import {
  MealFoodPortionFooter,
  MealFoodPortionNutritionPreview,
} from './MealFoodPortionFooter';

const servingPresets = [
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
  const { fontScale } = useWindowDimensions();
  const [unit, setUnit] = useState<MealFoodAmountUnit>('servings');
  const [amount, setAmount] = useState<MealFoodAmountDraft>(() => ({
    text: String(
      item.sharePeople && item.sharePeople > 1
        ? (item.shareTotal ?? item.portion)
        : item.portion,
    ),
    unit: 'servings',
  }));
  const [chosenPeople, setPeople] = useState(item.sharePeople ?? partySize);
  // An untouched new draft can receive the first saved default after refresh.
  if (chosenPeople === null && partySize !== null) setPeople(partySize);
  const people = chosenPeople ?? 1;
  const sharedWith = people > 1 ? people : null;
  const [attempted, setAttempted] = useState(false);
  const [editedQuantity, setEditedQuantity] = useState(false);
  const changeAmount = (value: MealFoodAmountDraft) => {
    setEditedQuantity(true);
    setAmount(value);
    setPeople(people);
  };
  const changePeople = (value: number) => {
    setEditedQuantity(true);
    setPeople(value);
  };
  const units = mealFoodAmountUnits(item);
  const unitLabel = (value: MealFoodAmountUnit) =>
    value === 'servings'
      ? t('diet.food.unitServings')
      : mealFoodUnitLabel(value);
  const sharing = people > 1;
  // A unit switch is presentation only. Legacy rows need not agree with
  // today's calculator; preserve their exact saved tuple until an actual edit.
  const next =
    editedQuantity || (item.sharePeople === null && sharing)
      ? calculateMealFoodAmount(item, amount, sharedWith)
      : {
          portion: item.portion,
          sharePeople: item.sharePeople,
          shareTotal: item.shareTotal,
        };
  const amountText = (portion: number) =>
    displayMealFoodAmount(
      item,
      { text: String(portion), unit: 'servings' },
      unit,
    );
  // A shared item's stored portion is rounded, but its measured amount uses
  // the same unrounded share that is used to calculate nutrients.
  const measuredPersonal =
    next && unit !== 'servings' ? amountText(effectiveMealPortion(next)) : '';
  const personal = next
    ? unit === 'servings'
      ? t('diet.food.portionCount', { portion: next.portion })
      : `${measuredPersonal} ${unitLabel(unit)}`
    : '—';
  const amountLabel = t('diet.food.amountSection');
  const spokenUnit =
    unit === 'servings'
      ? unitLabel(unit)
      : t(unit === 'ml' ? 'diet.food.unitMilliliters' : 'diet.food.unitGrams');
  const entered = displayMealFoodAmount(item, amount, unit);
  // Presets edit the currently displayed unit, not an approximated serving.
  const presets =
    unit === 'servings'
      ? servingPresets.map(([value, label]) => ({
          value,
          label,
          accessibilityLabel: t('diet.food.portionCount', { portion: value }),
        }))
      : measuredMealFoodPresets(item, unit, sharedWith).map(value => ({
          value,
          label: `${value} ${unitLabel(unit)}`,
          accessibilityLabel: `${value} ${spokenUnit}`,
        }));
  const selectedPreset = Number(entered.replace(',', '.'));
  const preview = [
    sharing ? t('diet.food.peopleCount', { people }) : t('diet.food.eatAlone'),
    next
      ? t('diet.food.savedPortion', {
          count:
            unit === 'servings'
              ? personal
              : `${measuredPersonal} ${spokenUnit}`,
        })
      : '',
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
        <View style={portionStyles.card} testID="diet-food-quantity-controls">
          <Text accessibilityRole="header" style={appTypography.headline}>
            {amountLabel}
          </Text>
          <View style={portionStyles.amountLine} testID="diet-food-amount-bar">
            <View style={portionStyles.amountInput}>
              <MealFoodInlineNumber
                label={t('diet.food.portion')}
                value={entered}
                saving={saving}
                onChangeText={text => changeAmount({ text, unit })}
              />
            </View>
            <MealFoodUnitDial
              disabled={saving}
              value={unit === 'servings' ? 'portion' : unit}
              options={units.map(id => ({
                value: id === 'servings' ? 'portion' : id,
                label: unitLabel(id),
              }))}
              onChange={value => {
                setPeople(people);
                setUnit(value === 'portion' ? 'servings' : value);
              }}
            />
          </View>
          <View style={portionStyles.presets}>
            {presets.map(({ value, label, accessibilityLabel }) => {
              const selected = selectedPreset === value;
              return (
                <MealFoodPortionChoice
                  key={value}
                  accessibilityLabel={accessibilityLabel}
                  selected={selected}
                  disabled={
                    saving ||
                    !calculateMealFoodAmount(
                      item,
                      { text: String(value), unit },
                      sharedWith,
                    )
                  }
                  onPress={() => changeAmount({ text: String(value), unit })}
                  label={label}
                  style={[
                    portionStyles.choice,
                    unit !== 'servings' && portionStyles.measuredChoice,
                    fontScale >= 1.5 && portionStyles.largeChoice,
                  ]}
                />
              );
            })}
          </View>
        </View>
        <MealFoodSharingChoices
          people={people}
          saving={saving}
          changePeople={changePeople}
        />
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
        <MealFoodPortionFooter
          personal={personal}
          spoken={preview}
          invalid={!next && attempted}
          saving={saving}
          onSave={() => {
            setAttempted(true);
            setPeople(people);
            if (next) onSave({ ...item, ...next });
          }}
        />
      </DietEditorEdgeScrollView>
    </KeyboardAvoidingView>
  );
}
