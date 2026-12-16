import {
  MEAL_LIMITS,
  MEAL_NUTRIENT_KEYS,
  type CustomFood,
  type MealMenuItem,
} from '@orot/domain';
import { useState } from 'react';
import { StyleSheet, TextInput, View, useWindowDimensions } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText } from '../layout/AppText';
import { appSpacing } from '../layout/appSpacing';
import { appTypography } from '../layout/appTypography';
import { MealFoodInlineNumber } from './MealFoodInlineNumber';
import { MealFoodSharingChoices } from './MealFoodSharingChoices';
import { MealFoodUnitDial } from './MealFoodUnitDial';
import { mealFoodUnitLabel } from './mealFoodDisplay';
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
  const { fontScale } = useWindowDimensions();
  const quantityLabel = t('diet.food.basis');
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
      <View style={manual.group}>
        <AppText style={appTypography.subheadStrong}>
          {t('diet.food.name')}
        </AppText>
        <TextInput
          accessibilityLabel={t('diet.food.name')}
          editable={!saving}
          style={styles.input}
          value={fields.name}
          onChangeText={updatedName =>
            setFields(previous => ({ ...previous, name: updatedName }))
          }
          maxLength={MEAL_LIMITS.menuNameLength}
        />
      </View>
      <View style={manual.group}>
        <AppText style={appTypography.subheadStrong}>{quantityLabel}</AppText>
        <View style={manual.quantity} testID="diet-new-food-basis">
          <View style={manual.quantityInput}>
            <MealFoodInlineNumber
              label={quantityLabel}
              value={fields.quantity}
              saving={saving}
              onChangeText={quantity =>
                setFields(previous => ({ ...previous, quantity }))
              }
            />
          </View>
          <MealFoodUnitDial
            options={[
              { value: 'portion', label: t('diet.food.unitServings') },
              { value: 'g', label: mealFoodUnitLabel('g') },
              { value: 'ml', label: mealFoodUnitLabel('ml') },
            ]}
            value={fields.unit === 'servings' ? 'portion' : fields.unit}
            disabled={saving}
            onChange={unit =>
              setFields(previous => ({
                ...previous,
                unit: unit === 'portion' ? 'servings' : unit,
              }))
            }
          />
        </View>
      </View>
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
        <View style={manual.nutrients}>
          {MEAL_NUTRIENT_KEYS.map(key => {
            const unit =
              key === 'energyKcal' ? 'kcal' : key.endsWith('Mg') ? 'mg' : 'g';
            const label = `${t(`diet.nutrition.${key}`)} (${unit})`;
            return (
              <View
                key={key}
                style={[manual.nutrient, fontScale >= 1.5 && manual.fullWidth]}
              >
                <AppText style={appTypography.subhead}>{label}</AppText>
                <TextInput
                  accessibilityLabel={label}
                  editable={!saving}
                  keyboardType="decimal-pad"
                  maxLength={12}
                  style={styles.input}
                  value={fields.nutrients[key] ?? ''}
                  onChangeText={text =>
                    setFields(previous => ({
                      ...previous,
                      nutrients: { ...previous.nutrients, [key]: text },
                    }))
                  }
                />
              </View>
            );
          })}
        </View>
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
  quantity: { flexDirection: 'row', alignItems: 'center', gap: appSpacing.sm },
  quantityInput: { flex: 1, minWidth: 0 },
  nutrients: { flexDirection: 'row', flexWrap: 'wrap', gap: appSpacing.sm },
  nutrient: { flexBasis: '45%', flexGrow: 1, gap: appSpacing.xs, minWidth: 0 },
  fullWidth: { flexBasis: '100%' },
});
