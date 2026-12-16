import {
  MEAL_NUTRIENT_KEYS,
  type CustomFood,
  type MealMenuItem,
} from '@orot/domain';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText } from '../layout/AppText';
import { appSpacing } from '../layout/appSpacing';
import { appTypography } from '../layout/appTypography';
import {
  MealEntryNameField,
  MealEntryBasisField,
  MealEntryNutrientFields,
} from './MealEntryNutritionFields';
import { MealFoodSharingChoices } from './MealFoodSharingChoices';
import { mealFoodStyles as styles } from './mealFoodStyles';
import { newManualFood, type NewManualFoodFields } from './manualNewFood';

export function MealFoodNewPanel({
  name,
  id,
  saving,
  partySize,
  onSave,
}: {
  name: string;
  id: string;
  saving: boolean;
  partySize: number | null;
  onSave(item: MealMenuItem, custom?: CustomFood): void;
}) {
  const [fields, setFields] = useState<NewManualFoodFields>(() => ({
    name,
    unit: 'servings',
    quantity: '1',
    nutrients: {},
  }));
  const [chosenPeople, setPeople] = useState(partySize);
  if (chosenPeople === null && partySize !== null) setPeople(partySize);
  const people = chosenPeople ?? partySize ?? 1;
  const [keep, setKeep] = useState(true);
  const [attempted, setAttempted] = useState(false);
  const result = newManualFood(
    fields,
    id,
    new Date().toISOString(),
    people,
    keep,
  );
  const draft = result?.status === 'ready' ? result : undefined;
  const precision =
    result?.status === 'precision' ? result.nutrient : undefined;

  return (
    <View style={manual.content} testID="diet-new-food-form">
      <MealEntryNameField
        value={fields.name}
        disabled={saving}
        onChange={updatedName =>
          setFields(previous => ({ ...previous, name: updatedName }))
        }
      />
      <MealEntryBasisField
        quantity={fields.quantity}
        unit={fields.unit}
        disabled={saving}
        changeQuantity={quantity =>
          setFields(previous => ({ ...previous, quantity }))
        }
        changeUnit={unit => setFields(previous => ({ ...previous, unit }))}
        testID="diet-new-food-basis"
      />
      <MealFoodSharingChoices
        people={people}
        saving={saving}
        changePeople={setPeople}
      />
      <View style={manual.group}>
        <AppText accessibilityRole="header" style={appTypography.headline}>
          {t('diet.food.optionalNutrition')}
        </AppText>
        <AppText style={styles.secondary}>
          {t('diet.food.nutritionBasisHint')}
        </AppText>
        <MealEntryNutrientFields
          keys={MEAL_NUTRIENT_KEYS}
          values={fields.nutrients}
          disabled={saving}
          onChange={(key, text) =>
            setFields(previous => ({
              ...previous,
              nutrients: { ...previous.nutrients, [key]: text },
            }))
          }
        />
        {draft?.inconsistent ? (
          <AppText style={styles.secondary}>
            {t('diet.food.verifyValues')}
          </AppText>
        ) : null}
      </View>
      <View style={manual.group} testID="diet-new-food-save-group">
        {!draft && attempted ? (
          <AppText accessibilityRole="alert" style={styles.error}>
            {precision
              ? t('diet.food.nutritionBasisPrecision', {
                  nutrient: t(`diet.nutrition.${precision}`),
                })
              : t('diet.food.invalid')}
          </AppText>
        ) : null}
        <View style={styles.wrap}>
          {[false, true].map(value => (
            <AppButton
              key={String(value)}
              accessibilityState={{ selected: keep === value }}
              disabled={saving}
              onPress={() => setKeep(value)}
              title={t(
                value ? 'diet.food.keepCustom' : 'diet.food.thisMealOnly',
              )}
              variant={keep === value ? 'secondary' : 'text'}
            />
          ))}
        </View>
        <AppButton
          busy={saving}
          onPress={() => {
            setAttempted(true);
            if (draft) onSave(draft.item, draft.custom);
          }}
          title={t('diet.food.save')}
        />
      </View>
    </View>
  );
}

const manual = StyleSheet.create({
  content: { gap: appSpacing.lg },
  group: { gap: appSpacing.sm },
});
