import {
  chooseMealSlot,
  MEAL_LIMITS,
  MEAL_SLOTS,
  type MealEntry,
} from '@orot/domain';
import { useState } from 'react';
import { Alert, ScrollView, StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appTypography } from '../layout/appTypography';
import { NavigationModal } from '../navigation/NavigationModal';
import { partyLabel, slotLabel } from './dietFormat';
import { setPartySize } from './mealEdits';
import { recalculateSharedMeal } from './mealFoodPortion';
import { MealDetailFieldRow } from './MealDetailFieldRow';

const partySizes = [
  null,
  ...Array.from(
    { length: MEAL_LIMITS.partySizeMaximum },
    (_, index) => index + 1,
  ),
];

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
  const [open, setOpen] = useState<'slot' | 'party' | null>(null);
  const now = () => new Date().toISOString();
  const party = meal.partySize;
  const saveParty = (size: number | null) => {
    const next = setPartySize(meal, size, now());
    if (next === meal) return;
    const save = (value: MealEntry) => onSave(value).catch(() => undefined);
    if (
      next.partySize === null ||
      !meal.menuItems.some(item => item.shareTotal !== null)
    ) {
      save(next);
      return;
    }
    const recalculated = recalculateSharedMeal(next, next.partySize);
    Alert.alert(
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
  const close = () => setOpen(null);
  return (
    <View style={styles.container}>
      <MealDetailFieldRow
        disabled={disabled}
        label={t('diet.detail.slot')}
        onPress={() => setOpen('slot')}
        testID="diet-meal-slot"
        value={slotLabel(meal.slot)}
      />
      <MealDetailFieldRow
        disabled={disabled}
        label={t('diet.detail.party')}
        onPress={() => setOpen('party')}
        testID="diet-meal-party"
        value={partyValue(party)}
      />
      {open ? (
        <NavigationModal
          visible
          onRequestClose={close}
          presentationStyle="pageSheet"
        >
          <ScrollView
            style={styles.sheet}
            contentContainerStyle={styles.content}
          >
            <Text accessibilityRole="header" style={appTypography.title2}>
              {t(open === 'slot' ? 'diet.detail.slot' : 'diet.detail.party')}
            </Text>
            {open === 'slot'
              ? MEAL_SLOTS.map(slot => (
                  <AppButton
                    key={slot}
                    accessibilityState={{ selected: slot === meal.slot }}
                    disabled={disabled}
                    onPress={() => {
                      close();
                      if (slot !== meal.slot || meal.slotSource === 'auto')
                        onSave(chooseMealSlot(meal, slot, now())).catch(
                          () => undefined,
                        );
                    }}
                    testID={`diet-meal-slot-${slot}`}
                    title={slotLabel(slot)}
                    variant="text"
                  />
                ))
              : partySizes.map(size => (
                  <AppButton
                    key={String(size)}
                    accessibilityState={{ selected: party === size }}
                    disabled={disabled}
                    onPress={() => {
                      close();
                      saveParty(size);
                    }}
                    testID={`diet-meal-party-${size ?? 'unset'}`}
                    title={partyValue(size)}
                    variant="text"
                  />
                ))}
            <AppButton
              title={t('diet.cancel')}
              onPress={close}
              testID="diet-meal-details-cancel"
              variant="cancel"
            />
          </ScrollView>
        </NavigationModal>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: appSpacing.xs },
  sheet: { backgroundColor: appColors.background, flex: 1 },
  content: { gap: appSpacing.xs, padding: appSpacing.xl },
});
