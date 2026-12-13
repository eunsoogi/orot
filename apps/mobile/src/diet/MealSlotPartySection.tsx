import {
  chooseMealSlot,
  MEAL_LIMITS,
  MEAL_SLOTS,
  type MealEntry,
} from '@orot/domain';
import { Alert, Pressable, StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { partyLabel, slotLabel } from './dietFormat';
import { setPartySize } from './mealEdits';
import { recalculateSharedMeal } from './mealFoodPortion';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';
import { appRadii } from '../layout/appRadii';

function Chip({
  label,
  selected,
  disabled,
  onPress,
  testID,
}: {
  readonly label: string;
  readonly selected: boolean;
  readonly disabled: boolean;
  readonly onPress: () => void;
  readonly testID: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.chip, selected && styles.chipSelected]}
      testID={testID}
    >
      <Text style={[styles.chipText, selected && styles.chipTextSelected]}>
        {label}
      </Text>
    </Pressable>
  );
}

const PARTY_CHOICES = [null, 1, 2, 3, 4, 5] as const;

/** 끼니 (five slots) and 함께 먹은 인원 (unset by default, 1 to 20). SPEC 5.4, 7. */
export function MealSlotPartySection({
  meal,
  disabled,
  onSave,
}: {
  readonly meal: MealEntry;
  readonly disabled: boolean;
  readonly onSave: (meal: MealEntry) => Promise<boolean>;
}) {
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
  return (
    <View style={styles.container}>
      <View style={styles.section} testID="diet-meal-slot">
        <Text accessibilityRole="header" style={styles.heading}>
          {t('diet.detail.slot')}
        </Text>
        <View style={styles.chips}>
          {MEAL_SLOTS.map(slot => (
            <Chip
              disabled={disabled}
              key={slot}
              label={slotLabel(slot)}
              onPress={() =>
                slot !== meal.slot || meal.slotSource === 'auto'
                  ? onSave(chooseMealSlot(meal, slot, now())).catch(
                      () => undefined,
                    )
                  : undefined
              }
              selected={slot === meal.slot}
              testID={`diet-meal-slot-${slot}`}
            />
          ))}
        </View>
      </View>
      <View style={styles.section} testID="diet-meal-party">
        <Text accessibilityRole="header" style={styles.heading}>
          {t('diet.detail.party')}
        </Text>
        <View style={styles.chips}>
          {PARTY_CHOICES.map(choice => (
            <Chip
              disabled={disabled}
              key={String(choice)}
              label={
                choice === null
                  ? t('diet.party.unset')
                  : choice === 5
                    ? t('diet.party.countOrMore', { count: 5 })
                    : partyLabel(choice)!
              }
              onPress={() =>
                // "5명+" keeps a larger count chosen with the stepper.
                choice === 5 && party !== null && party >= 5
                  ? undefined
                  : saveParty(choice)
              }
              selected={
                choice === 5 ? party !== null && party >= 5 : party === choice
              }
              testID={`diet-meal-party-${choice ?? 'unset'}`}
            />
          ))}
        </View>
        <View style={styles.stepper}>
          <AppButton
            accessibilityLabel={t('diet.party.decrease')}
            disabled={disabled || party === null || party <= 1}
            onPress={() => saveParty((party ?? 1) - 1)}
            size="compact"
            testID="diet-meal-party-decrease"
            title="−"
            variant="secondary"
          />
          <Text
            accessibilityLiveRegion="polite"
            style={styles.stepperValue}
            testID="diet-meal-party-value"
          >
            {party === null ? t('diet.party.unset') : partyLabel(party)}
          </Text>
          <AppButton
            accessibilityLabel={t('diet.party.increase')}
            disabled={disabled || (party ?? 0) >= MEAL_LIMITS.partySizeMaximum}
            onPress={() => saveParty((party ?? 0) + 1)}
            size="compact"
            testID="diet-meal-party-increase"
            title="+"
            variant="secondary"
          />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: appSpacing.xl },
  section: { gap: appSpacing.sm },
  heading: {
    color: appColors.secondary,
    fontSize: appFontSizes.subhead,
    fontWeight: '600',
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: appSpacing.sm },
  chip: {
    backgroundColor: appColors.surface,
    borderRadius: appRadii.full,
    justifyContent: 'center',
    minHeight: 44,
    paddingHorizontal: appSpacing.cozy,
  },
  chipSelected: { backgroundColor: appColors.primarySoft },
  chipText: { color: appColors.text, fontSize: appFontSizes.callout },
  chipTextSelected: { color: appColors.primaryText, fontWeight: '600' },
  stepper: { alignItems: 'center', flexDirection: 'row', gap: appSpacing.md },
  stepperValue: {
    color: appColors.text,
    fontSize: appFontSizes.headline,
    fontVariant: ['tabular-nums'],
    minWidth: 64,
    textAlign: 'center',
  },
});
