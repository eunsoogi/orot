import { chooseMealSlot, MEAL_SLOTS, type MealEntry } from '@orot/domain';
import { useLayoutEffect, useRef, useState } from 'react';
import { Alert, Platform, StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppText as Text } from '../layout/AppText';
import { appSpacing } from '../layout/appSpacing';
import { appTypography } from '../layout/appTypography';
import { partyLabel, slotLabel } from './dietFormat';
import { displayedMealPartySize, setPartySize } from './mealEdits';
import { recalculateSharedMeal } from './mealFoodPortion';
import { MealDetailPill } from './MealDetailPill';
import { MealPartyPicker } from './MealPartyPicker';
import { presentConfirmation } from '../ui/confirmDialog';

function partyValue(value: number | null) {
  return partyLabel(value) ?? t('diet.party.unset');
}

/** Compact values lead to their existing owner-checked edits, never duplicate controls. */
export function MealSlotPartySection({
  meal,
  disabled,
  onSave,
}: {
  readonly meal: MealEntry;
  readonly disabled: boolean;
  readonly onSave: (meal: MealEntry) => Promise<boolean>;
}) {
  const [picker, setPicker] = useState<{ meal: MealEntry }>();
  const activePicker = useRef(picker);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      activePicker.current = undefined;
    };
  }, []);
  const current = useRef({ meal, disabled });
  current.current = { meal, disabled };
  useLayoutEffect(() => {
    if (
      picker &&
      activePicker.current === picker &&
      (picker.meal !== meal || disabled)
    ) {
      activePicker.current = undefined;
      setPicker(undefined);
    }
  }, [disabled, meal, picker]);
  const now = () => new Date().toISOString();
  const party = displayedMealPartySize(meal);
  const saveParty = (size: number | null) => {
    const next = setPartySize(meal, size, now());
    if (next === meal) return;
    const save = async (value: MealEntry) =>
      mounted.current &&
      current.current.meal === meal &&
      !current.current.disabled
        ? onSave(value).catch(() => undefined)
        : false;
    if (
      next.partySize === null ||
      !meal.menuItems.some(item => item.shareTotal !== null)
    ) {
      save(next);
      return;
    }
    const recalculated = recalculateSharedMeal(next, next.partySize);
    presentConfirmation(
      t('diet.food.recalculate'),
      undefined,
      [
        {
          text: t('diet.food.keepPortions'),
          style: 'cancel',
          onPress: () => {
            save(next);
          },
        },
        {
          text: t('diet.food.recalculateConfirm'),
          onPress: () => {
            save(recalculated ?? next).then(saved => {
              if (saved && !recalculated)
                Alert.alert(t('diet.food.recalculateUnavailable'));
            });
          },
        },
      ],
      { cancelable: false },
    );
  };
  const finishPicker = (selection: typeof picker, size?: number | null) => {
    if (!selection || activePicker.current !== selection) return;
    activePicker.current = undefined;
    setPicker(undefined);
    if (
      size !== undefined &&
      current.current.meal === selection.meal &&
      !current.current.disabled
    )
      saveParty(size);
  };
  const presets = [null, 1, 2, 3, 4] as const;
  const custom = party !== null && party > 4;
  return (
    <View style={styles.container}>
      <Text accessibilityRole="header" style={appTypography.headline}>
        {t('diet.detail.slot')}
      </Text>
      <View style={styles.pills} testID="diet-meal-slot">
        {MEAL_SLOTS.map(slot => (
          <MealDetailPill
            key={slot}
            selected={slot === meal.slot}
            disabled={disabled}
            onPress={() => {
              if (slot !== meal.slot || meal.slotSource === 'auto')
                onSave(chooseMealSlot(meal, slot, now())).catch(
                  () => undefined,
                );
            }}
            testID={`diet-meal-slot-${slot}`}
            title={slotLabel(slot)}
          />
        ))}
      </View>
      <Text accessibilityRole="header" style={appTypography.headline}>
        {t('diet.detail.party')}
      </Text>
      <View style={styles.pills} testID="diet-meal-party">
        {presets.map(size => (
          <MealDetailPill
            key={String(size)}
            selected={party === size}
            disabled={disabled}
            onPress={() => saveParty(size)}
            testID={`diet-meal-party-${size ?? 'unset'}`}
            title={partyValue(size)}
          />
        ))}
        <MealDetailPill
          selected={custom}
          disabled={disabled || Platform.OS !== 'ios'}
          onPress={() => {
            if (disabled || activePicker.current?.meal === meal) return;
            const selection = { meal };
            activePicker.current = selection;
            setPicker(selection);
          }}
          testID="diet-meal-party-custom"
          title={custom ? partyValue(party) : t('diet.detail.partyCustom')}
          accessibilityLabel={
            custom
              ? `${t('diet.detail.partyCustom')}, ${partyValue(party)}`
              : undefined
          }
        />
      </View>
      {picker?.meal === meal && !disabled ? (
        <MealPartyPicker
          party={party}
          onCancel={() => finishPicker(picker)}
          onConfirm={size => finishPicker(picker, size)}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: appSpacing.sm },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: appSpacing.sm },
});
