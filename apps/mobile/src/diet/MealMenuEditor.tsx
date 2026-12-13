import { MEAL_LIMITS, type MealEntry, type MealMenuItem } from '@orot/domain';
import { useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import { t } from '../i18n';
import { AppSymbol } from '../layout/AppSymbol';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import {
  removeMenuItem,
  renameMenuItem,
  type MenuEditError,
} from './mealEdits';
import { DietMenuNutrition } from './DietNutritionSummary';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes, appTypography } from '../layout/appTypography';
import { appRadii } from '../layout/appRadii';
import { mealFoodEnergyLabel } from './mealFoodDisplay';

export function menuErrorMessage(error: MenuEditError): string {
  switch (error) {
    case 'limit':
      return t('diet.detail.menuLimit');
    case 'too_long':
      return t('diet.detail.menuTooLong');
    default:
      return t('diet.detail.menuNameRequired');
  }
}

/**
 * Manual and photo-derived menu names (SPEC 6): up to 12 items of up to 60 characters. Edits
 * save when a field ends editing. The nutrition action opens the saved item's snapshot.
 */
export function MealMenuEditor({
  meal,
  disabled,
  onSave,
  onEditFood,
}: {
  readonly meal: MealEntry;
  readonly disabled: boolean;
  readonly onSave: (meal: MealEntry) => Promise<boolean>;
  readonly onEditFood?: (item: MealMenuItem, index: number) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  // A refused rename remounts the fields so they show the stored names again.
  const [resets, setResets] = useState(0);
  const full = meal.menuItems.length >= MEAL_LIMITS.menuItemsPerMeal;
  const now = () => new Date().toISOString();

  const apply = async (next: MealEntry | MenuEditError) => {
    if (typeof next === 'string') {
      setError(menuErrorMessage(next));
      return false;
    }
    setError(null);
    return next === meal ? true : onSave(next);
  };

  return (
    <View style={styles.section} testID="diet-meal-menu">
      {meal.menuItems.length === 0 ? (
        <Text style={styles.empty}>{t('diet.detail.menuEmpty')}</Text>
      ) : null}
      {meal.menuItems.map((item, index) => (
        <View
          key={`${index}-${item.name}-${resets}`}
          style={styles.item}
          testID={`diet-meal-menu-row-${index}`}
        >
          <View style={styles.row}>
            <TextInput
              accessibilityLabel={t('diet.detail.menuPlaceholder')}
              defaultValue={item.name}
              editable={!disabled}
              maxLength={MEAL_LIMITS.menuNameLength}
              onEndEditing={event =>
                apply(
                  renameMenuItem(meal, index, event.nativeEvent.text, now()),
                )
                  .then(saved => saved || setResets(count => count + 1))
                  .catch(() => setResets(count => count + 1))
              }
              style={styles.input}
              testID={`diet-meal-menu-item-${index}`}
            />
            <Pressable
              accessibilityLabel={t('diet.detail.menuRemove', {
                name: item.name,
              })}
              accessibilityRole="button"
              accessibilityState={{ disabled }}
              disabled={disabled}
              onPress={() =>
                apply(removeMenuItem(meal, index, now())).catch(() => undefined)
              }
              style={({ pressed }) => [
                styles.remove,
                (pressed || disabled) && styles.dimmed,
              ]}
              testID={`diet-meal-menu-remove-${index}`}
            >
              <View pointerEvents="none" accessibilityElementsHidden>
                <AppSymbol name="trash" color={appColors.secondary} size={16} />
              </View>
            </Pressable>
          </View>
          {onEditFood ? (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled }}
              accessibilityLabel={t('diet.food.editPortionLabel', {
                name: item.name,
                portion: t('diet.food.portionCount', {
                  portion: item.portion,
                }),
                energy: mealFoodEnergyLabel(item, true),
              })}
              disabled={disabled}
              onPress={() => onEditFood(item, index)}
              style={({ pressed }) => [
                styles.serving,
                (pressed || disabled) && styles.dimmed,
              ]}
              testID={`diet-meal-menu-serving-${index}`}
            >
              <View style={styles.servingValues}>
                <Text style={styles.servingValue}>
                  {t('diet.food.portionCount', { portion: item.portion })}
                </Text>
                <Text style={styles.servingValue}>
                  {mealFoodEnergyLabel(item)}
                </Text>
              </View>
            </Pressable>
          ) : null}
          <DietMenuNutrition
            item={item}
            testID={`diet-detail-menu-nutrition-${index}`}
          />
        </View>
      ))}
      {full ? (
        <Text style={styles.hint}>{t('diet.detail.menuLimit')}</Text>
      ) : null}
      {error ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: appSpacing.md },
  empty: { color: appColors.secondary, fontSize: appFontSizes.callout },
  item: {
    gap: appSpacing.xs,
    padding: appSpacing.sm,
    backgroundColor: appColors.background,
    borderRadius: appRadii.card,
  },
  row: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    gap: appSpacing.sm,
  },
  input: {
    color: appColors.text,
    flex: 1,
    minWidth: 0,
    ...appTypography.body,
    fontWeight: '600',
    minHeight: 44,
    paddingHorizontal: appSpacing.xs,
  },
  remove: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  serving: {
    alignSelf: 'flex-start',
    minHeight: 44,
    maxWidth: '100%',
    justifyContent: 'center',
    paddingHorizontal: appSpacing.xs,
    gap: appSpacing.micro,
  },
  servingValues: { flexDirection: 'row', flexWrap: 'wrap', gap: appSpacing.sm },
  servingValue: { ...appTypography.subheadStrong, color: appColors.text },
  dimmed: { opacity: 0.7 },
  hint: { color: appColors.secondary, fontSize: appFontSizes.subhead },
  error: { color: appColors.danger, fontSize: appFontSizes.subhead },
});
