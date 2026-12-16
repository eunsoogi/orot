import {
  MEAL_LIMITS,
  mealNutritionTotals,
  type MealEntry,
  type MealMenuItem,
} from '@orot/domain';
import { Fragment, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { PillTextInput } from '../layout/PillTextInput';
import { AppSymbol } from '../layout/AppSymbol';
import { AppText as Text } from '../layout/AppText';
import { SettingsNotificationDivider } from '../routes/SettingsNotificationDivider';
import { appColors } from '../layout/appColors';
import {
  removeMenuItem,
  renameMenuItem,
  type MenuEditError,
} from './mealEdits';
import { DietMacroTotals } from './DietMacroTotals';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes, appTypography } from '../layout/appTypography';
import { mealFoodEnergyLabel, mealFoodPortionLabel } from './mealFoodDisplay';
import { canLinkMealFoodNutrition } from './mealFoodSnapshot';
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
  onLinkFood,
}: {
  readonly meal: MealEntry;
  readonly disabled: boolean;
  readonly onSave: (meal: MealEntry) => Promise<boolean>;
  readonly onEditFood?: (item: MealMenuItem, index: number) => void;
  readonly onLinkFood?: (item: MealMenuItem, index: number) => void;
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
      {meal.menuItems.map((item, index) => {
        const totals = mealNutritionTotals([item]);
        return (
          <Fragment key={`${index}-${item.name}-${resets}`}>
            {index > 0 ? (
              <SettingsNotificationDivider testID="diet-meal-menu-separator" />
            ) : null}
            <View style={styles.item} testID={`diet-meal-menu-row-${index}`}>
              <Text style={styles.servingValue}>
                {t('diet.detail.menuEditName')}
              </Text>
              <View style={styles.row}>
                <View
                  style={styles.copy}
                  testID={`diet-meal-menu-copy-${index}`}
                >
                  <View style={styles.inputSlot}>
                    <PillTextInput
                      accessibilityLabel={t('diet.detail.menuEditName')}
                      accessibilityState={{ disabled }}
                      defaultValue={item.name}
                      containerTestID={`diet-meal-menu-name-pill-${index}`}
                      inputTypography={appTypography.title3}
                      editable={!disabled}
                      maxLength={MEAL_LIMITS.menuNameLength}
                      onEndEditing={event =>
                        apply(
                          renameMenuItem(
                            meal,
                            index,
                            event.nativeEvent.text,
                            now(),
                          ),
                        )
                          .then(saved => saved || setResets(count => count + 1))
                          .catch(() => setResets(count => count + 1))
                      }
                      testID={`diet-meal-menu-item-${index}`}
                    />
                  </View>
                  {onEditFood ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ disabled }}
                      accessibilityLabel={t('diet.food.editPortionLabel', {
                        name: item.name,
                        portion: mealFoodPortionLabel(item, true),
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
                      <Text style={styles.servingValue}>
                        {mealFoodPortionLabel(item)}
                      </Text>
                      <View pointerEvents="none" accessibilityElementsHidden>
                        <AppSymbol
                          name="chevron.forward"
                          color={appColors.secondary}
                          size={12}
                        />
                      </View>
                    </Pressable>
                  ) : null}
                </View>
                <Pressable
                  accessibilityLabel={t('diet.detail.menuRemove', {
                    name: item.name,
                  })}
                  accessibilityRole="button"
                  accessibilityState={{ disabled }}
                  disabled={disabled}
                  onPress={() =>
                    apply(removeMenuItem(meal, index, now())).catch(
                      () => undefined,
                    )
                  }
                  style={({ pressed }) => [
                    styles.remove,
                    (pressed || disabled) && styles.dimmed,
                  ]}
                  testID={`diet-meal-menu-remove-${index}`}
                >
                  <View pointerEvents="none" accessibilityElementsHidden>
                    <AppSymbol
                      name="trash"
                      color={appColors.secondary}
                      size={16}
                    />
                  </View>
                </Pressable>
              </View>
              {onLinkFood && canLinkMealFoodNutrition(item) ? (
                <AppButton
                  disabled={disabled}
                  title={t('diet.food.linkNutrition')}
                  accessibilityLabel={t('diet.food.linkNutritionFor', {
                    name: item.name,
                  })}
                  onPress={() => onLinkFood(item, index)}
                  size="compact"
                  variant="secondary"
                  testID={`diet-meal-menu-link-food-${index}`}
                />
              ) : (
                <DietMacroTotals
                  totals={totals}
                  testIDPrefix={`diet-detail-menu-nutrition-${index}`}
                  describeMissing
                  showEnergy
                  showSodium
                />
              )}
            </View>
          </Fragment>
        );
      })}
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
  item: { gap: appSpacing.xs, paddingVertical: appSpacing.xs },
  row: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    gap: appSpacing.sm,
  },
  copy: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: appSpacing.xs,
  },
  inputSlot: {
    flexBasis: 136,
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
  },
  remove: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  serving: {
    minHeight: 44,
    maxWidth: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: appSpacing.xs,
    gap: appSpacing.micro,
  },
  servingValue: { ...appTypography.subhead, color: appColors.secondary },
  dimmed: { opacity: 0.7 },
  hint: { color: appColors.secondary, fontSize: appFontSizes.subhead },
  error: { color: appColors.danger, fontSize: appFontSizes.subhead },
});
