import {
  MEAL_NUTRIENT_KEYS,
  type CustomFood,
  type MealNutrientKey,
} from '@orot/domain';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText } from '../layout/AppText';
import { appSpacing } from '../layout/appSpacing';
import { appTypography } from '../layout/appTypography';
import { useNavigationRouteActions } from '../navigation/useNavigationRouteActions';
import {
  MealEntryBasisField,
  MealEntryNameField,
  MealEntryNutrientFields,
} from './MealEntryNutritionFields';
import { MealFoodSnapshotNutritionFields } from './MealFoodSnapshotNutritionFields';
import { mealFoodStyles } from './mealFoodStyles';
import {
  initialSavedFoodBasis,
  resolveSavedFoodBasis,
  savedFoodEntry,
} from './savedFoodEntry';

const measuredSummaries = ['energyKcal', 'sodiumMg'] as const;
const grams = MEAL_NUTRIENT_KEYS.filter(
  key => key !== 'energyKcal' && key !== 'sodiumMg',
);

export function MealFoodDirectPanel({
  name,
  original,
  nestedNutrition,
  id,
  saving,
  onSave,
  onRemove,
}: {
  name: string;
  original?: CustomFood;
  nestedNutrition?: boolean;
  id: string;
  saving: boolean;
  onSave(
    food: CustomFood,
    enteredBasisAmount: boolean,
  ): false | void | Promise<unknown>;
  onRemove?(): void | Promise<unknown>;
}) {
  const [fields, setFields] = useState(() => ({
    name,
    ...initialSavedFoodBasis(original),
    enteredBasisAmount: false,
    nutrients: Object.fromEntries(
      MEAL_NUTRIENT_KEYS.map(key => [
        key,
        original?.nutrients[key] == null ? '' : String(original.nutrients[key]),
      ]),
    ),
  }));
  const [attempted, setAttempted] = useState(false);
  const [declined, setDeclined] = useState<typeof fields>();
  const basis = resolveSavedFoodBasis(fields, original);
  const value = savedFoodEntry(
    fields,
    id,
    new Date().toISOString(),
    original,
    basis,
  );
  const saveLabel = t('diet.food.save');
  const removeLabel = t('diet.food.removeCustom');
  const save = () => {
    setAttempted(true);
    if (!value) return;
    const result = onSave(value.food, fields.enteredBasisAmount);
    if (result === false) {
      setDeclined(fields);
      return;
    }
    return result;
  };
  const hosted = useNavigationRouteActions([
    {
      id: 'page:save-food-nutrition',
      label: saveLabel,
      accessibilityLabel: saveLabel,
      testID: 'diet-food-nutrition-rail-save',
      systemImageName: 'checkmark',
      disabled: saving,
      busy: saving,
      onPress: save,
    },
    ...(onRemove
      ? [
          {
            id: 'page:remove-custom-food',
            label: removeLabel,
            accessibilityLabel: removeLabel,
            testID: 'diet-food-nutrition-rail-remove',
            systemImageName: 'trash',
            destructive: true,
            disabled: saving,
            onPress: onRemove,
          },
        ]
      : []),
  ]);
  function changeNutrient(key: MealNutrientKey, text: string) {
    setFields(previous => ({
      ...previous,
      nutrients: { ...previous.nutrients, [key]: text },
    }));
  }
  const warnings = (
    <>
      {value?.inconsistent ? (
        <AppText style={mealFoodStyles.secondary}>
          {t('diet.food.verifyValues')}
        </AppText>
      ) : null}
      {(!value || declined === fields) && attempted ? (
        <AppText accessibilityRole="alert" style={mealFoodStyles.error}>
          {t('diet.food.invalid')}
        </AppText>
      ) : null}
    </>
  );
  return (
    <View style={styles.form} testID="diet-food-nutrition-form">
      <MealEntryNameField
        value={fields.name}
        disabled={saving}
        onChange={next => setFields(previous => ({ ...previous, name: next }))}
      />
      {nestedNutrition ? (
        <MealFoodSnapshotNutritionFields
          quantity={fields.quantity}
          unit={fields.unit}
          nutrients={fields.nutrients}
          disabled={saving}
          changeQuantity={quantity =>
            setFields(previous => ({
              ...previous,
              quantity,
              enteredBasisAmount: true,
            }))
          }
          // The prefilled number still belonged to its former dimension.
          changeUnit={unit =>
            setFields(previous => ({
              ...previous,
              unit,
              enteredBasisAmount:
                previous.unit === unit && previous.enteredBasisAmount,
            }))
          }
          changeNutrient={changeNutrient}
        >
          {warnings}
        </MealFoodSnapshotNutritionFields>
      ) : (
        <>
          <View style={styles.group}>
            <MealEntryBasisField
              quantity={fields.quantity}
              unit={fields.unit}
              disabled={saving}
              changeQuantity={quantity =>
                setFields(previous => ({ ...previous, quantity }))
              }
              changeUnit={unit =>
                setFields(previous => ({ ...previous, unit }))
              }
              testID="diet-food-nutrition-basis"
            />
            {basis ? (
              <AppText
                style={mealFoodStyles.secondary}
                testID="diet-food-nutrition-basis-label"
              >
                {basis.label}
              </AppText>
            ) : null}
          </View>
          <View style={styles.group}>
            <AppText accessibilityRole="header" style={appTypography.headline}>
              {t('diet.food.optionalNutrition')}
            </AppText>
            <AppText style={mealFoodStyles.secondary}>
              {t('diet.food.nutritionBasisHint')}
            </AppText>
            <MealEntryNutrientFields
              keys={measuredSummaries}
              values={fields.nutrients}
              disabled={saving}
              onChange={changeNutrient}
            />
            <MealEntryNutrientFields
              keys={grams}
              values={fields.nutrients}
              disabled={saving}
              onChange={changeNutrient}
            />
            {warnings}
          </View>
        </>
      )}
      {!hosted ? (
        <View style={styles.actions}>
          {onRemove ? (
            <AppButton
              disabled={saving}
              onPress={onRemove}
              title={removeLabel}
              variant="destructive"
            />
          ) : null}
          <AppButton
            busy={saving}
            onPress={save}
            title={saveLabel}
            variant="secondary"
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  form: { gap: appSpacing.lg },
  group: { gap: appSpacing.sm },
  actions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    flexWrap: 'wrap',
    gap: appSpacing.sm,
  },
});
