import type { MealMenuItem } from '@orot/domain';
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
import { useNavigationRouteActions } from '../navigation/useNavigationRouteActions';
import { AppText as Text } from '../layout/AppText';
import { portionStyles } from './mealFoodPortionStyles';
import { appTypography } from '../layout/appTypography';
import { mealFoodPortionLabel, mealFoodUnitLabel } from './mealFoodDisplay';
import { MealFoodPortionChoice } from './MealFoodPortionChoice';
import { MealFoodUnitDial } from './MealFoodUnitDial';
import { MealFoodSharingChoices } from './MealFoodSharingChoices';
import {
  calculateMealFoodAmount,
  displayMealFoodAmount,
  initialMealFoodAmount,
  selectMealFoodAmount,
  startSupportedMealFoodUnit,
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
  allowModalSave = false,
}: {
  item: MealMenuItem;
  partySize: number | null;
  onSave(item: MealMenuItem): void | Promise<void>;
  onEditNutrition?(): void;
  saving: boolean;
  allowModalSave?: boolean;
}) {
  const { fontScale } = useWindowDimensions();
  const [amount, setAmount] = useState(() => initialMealFoodAmount(item));
  const [unit, setUnit] = useState(amount.unit);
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
  const supportedUnits = mealFoodAmountUnits(item);
  const canEditAmount = supportedUnits.includes(unit);
  const units = canEditAmount ? supportedUnits : [...supportedUnits, unit];
  const changeUnit = (next: MealFoodAmountUnit) => {
    const draft = startSupportedMealFoodUnit(item, amount, next);
    if (draft) changeAmount(draft);
    setUnit(next);
  };
  const unitLabel = (value: MealFoodAmountUnit) =>
    value === 'servings'
      ? t('diet.food.unitServings')
      : mealFoodUnitLabel(value);
  const sharing = people > 1;
  const next = selectMealFoodAmount(
    item,
    amount,
    unit,
    sharedWith,
    editedQuantity,
  );
  const personal = next ? mealFoodPortionLabel(next, false, unit) : '—';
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
          count: mealFoodPortionLabel(next, true, unit),
        })
      : '',
  ]
    .filter(Boolean)
    .join(' ');
  const save = () => {
    setAttempted(true);
    setPeople(people);
    if (next) return onSave(next);
  };
  const saveLabel = t('diet.food.save');
  const railSave = useNavigationRouteActions(
    [
      {
        id: 'page:save-food-portion',
        label: saveLabel,
        accessibilityLabel: saveLabel,
        testID: 'diet-food-portion-rail-save',
        systemImageName: 'checkmark',
        railAnchor: 'top',
        disabled: saving,
        busy: saving,
        onPress: save,
      },
    ],
    allowModalSave,
  );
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
                saving={saving || !canEditAmount}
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
              onChange={value =>
                changeUnit(value === 'portion' ? 'servings' : value)
              }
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
          saving={saving || !canEditAmount}
          changePeople={changePeople}
        />
        <MealFoodPortionNutritionPreview previewItem={next} />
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
          onSave={railSave ? undefined : save}
        />
      </DietEditorEdgeScrollView>
    </KeyboardAvoidingView>
  );
}
