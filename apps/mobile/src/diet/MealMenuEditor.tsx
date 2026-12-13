import { MEAL_LIMITS, type MealEntry, type MealMenuItem } from '@orot/domain';
import { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import {
  addMenuName,
  removeMenuItem,
  renameMenuItem,
  type MenuEditError,
} from './mealEdits';
import { MealMenuAiBadge } from './MealMenuAiBadge';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';
import { appRadii } from '../layout/appRadii';
import { mealFoodEnergyLabel, mealFoodSourceLabel } from './mealFoodDisplay';

function menuErrorMessage(error: MenuEditError): string {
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
  const [draft, setDraft] = useState('');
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

  const addDraft = async () => {
    if (!draft.trim()) return;
    if (await apply(addMenuName(meal, draft, now()))) setDraft('');
  };

  return (
    <View style={styles.section} testID="diet-meal-menu">
      <Text accessibilityRole="header" style={styles.heading}>
        {t('diet.detail.menu')}
      </Text>
      {meal.menuItems.length === 0 ? (
        <Text style={styles.empty}>{t('diet.detail.menuEmpty')}</Text>
      ) : null}
      {meal.menuItems.map((item, index) => (
        <View key={`${index}-${item.name}-${resets}`} style={styles.row}>
          {item.nameSource === 'ai' ? (
            <MealMenuAiBadge testID={`diet-meal-menu-ai-${index}`} />
          ) : null}
          <TextInput
            accessibilityLabel={
              item.nameSource === 'ai'
                ? t('diet.menu.aiItem', { name: item.name })
                : t('diet.detail.menuPlaceholder')
            }
            defaultValue={item.name}
            editable={!disabled}
            maxLength={MEAL_LIMITS.menuNameLength}
            onEndEditing={event =>
              apply(renameMenuItem(meal, index, event.nativeEvent.text, now()))
                .then(saved => saved || setResets(count => count + 1))
                .catch(() => setResets(count => count + 1))
            }
            style={styles.input}
            testID={`diet-meal-menu-item-${index}`}
          />
          <AppButton
            accessibilityLabel={t('diet.detail.menuRemove', {
              name: item.name,
            })}
            disabled={disabled}
            onPress={() =>
              apply(removeMenuItem(meal, index, now())).catch(() => undefined)
            }
            size="compact"
            testID={`diet-meal-menu-remove-${index}`}
            title="✕"
            variant="text"
          />
          {onEditFood ? (
            <AppButton
              disabled={disabled}
              onPress={() => onEditFood(item, index)}
              size="compact"
              variant="text"
              accessibilityLabel={t('diet.food.editPortionLabel', {
                name: item.name,
                portion: t('diet.food.portionCount', { portion: item.portion }),
                energy: mealFoodEnergyLabel(item, true),
                source: item.nutritionSource
                  ? mealFoodSourceLabel(item.nutritionSource)
                  : t('diet.food.sourceMissing'),
              })}
              title={`${t('diet.food.portionCount', { portion: item.portion })} · ${mealFoodEnergyLabel(item)} · ${mealFoodSourceLabel(item.nutritionSource)}`}
            />
          ) : null}
        </View>
      ))}
      <View style={styles.row}>
        <TextInput
          accessibilityLabel={t('diet.detail.menuPlaceholder')}
          editable={!disabled && !full}
          maxLength={MEAL_LIMITS.menuNameLength}
          onChangeText={setDraft}
          onSubmitEditing={() => addDraft().catch(() => undefined)}
          placeholder={t('diet.detail.menuPlaceholder')}
          placeholderTextColor={appColors.secondary}
          returnKeyType="done"
          style={styles.input}
          testID="diet-meal-menu-input"
          value={draft}
        />
        <AppButton
          disabled={disabled || full || !draft.trim()}
          onPress={() => addDraft().catch(() => undefined)}
          size="compact"
          testID="diet-meal-menu-add"
          title={t('diet.detail.menuAdd')}
          variant="secondary"
        />
      </View>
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
  section: { gap: appSpacing.sm },
  heading: {
    color: appColors.secondary,
    fontSize: appFontSizes.subhead,
    fontWeight: '600',
  },
  empty: { color: appColors.secondary, fontSize: appFontSizes.callout },
  row: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: appSpacing.sm,
  },
  input: {
    backgroundColor: appColors.surface,
    borderRadius: appRadii.md,
    color: appColors.text,
    flexBasis: 160,
    flexGrow: 1,
    flexShrink: 1,
    fontSize: appFontSizes.body,
    minHeight: 44,
    paddingHorizontal: appSpacing.md,
  },
  hint: { color: appColors.secondary, fontSize: appFontSizes.subhead },
  error: { color: appColors.danger, fontSize: appFontSizes.subhead },
});
