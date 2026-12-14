import type { MealNutritionTotals } from '@orot/domain';
import { StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appTypography } from '../layout/appTypography';
import {
  dietMacroKeys,
  dietCompactNutrientNotes,
  dietNutrientPresentation,
} from './dietNutrientPresentation';

const labels = {
  carbohydrateG: 'diet.overview.carbohydrate',
  proteinG: 'diet.overview.protein',
  fatG: 'diet.overview.fat',
  sugarsG: 'diet.overview.sugar',
  energyKcal: 'diet.nutrition.energyKcal',
  sodiumMg: 'diet.nutrition.sodiumMg',
} as const;

/** Today, saved meals, and menu items use the same cells with caller-selected metrics. */
export function DietMacroTotals({
  totals,
  testIDPrefix,
  describeMissing = false,
  showEnergy = false,
  showSodium = false,
  noteDetail = 'full',
  compact = false,
}: {
  readonly totals: MealNutritionTotals | null;
  readonly testIDPrefix: string;
  readonly describeMissing?: boolean;
  readonly showEnergy?: boolean;
  readonly showSodium?: boolean;
  readonly noteDetail?: 'full' | 'compact';
  readonly compact?: boolean;
}) {
  const keys: (keyof typeof labels)[] = [...dietMacroKeys];
  if (showEnergy) keys.push('energyKcal');
  if (showSodium) keys.push('sodiumMg');
  return (
    <View
      style={
        compact ? [styles.nutrients, styles.compactNutrients] : styles.nutrients
      }
    >
      {keys.map(key => {
        const nutrient = dietNutrientPresentation(
          key,
          totals?.[key],
          totals?.mealsWithoutMenu,
        );
        const notes =
          noteDetail === 'compact'
            ? dietCompactNutrientNotes(nutrient)
            : [
                ...nutrient.coverage,
                ...(nutrient.estimated ? [t('diet.overview.estimated')] : []),
              ];
        return (
          <View
            key={key}
            style={
              compact ? [styles.nutrient, styles.compactCell] : styles.nutrient
            }
            testID={`${testIDPrefix}-${key}`}
          >
            <AppText style={styles.label}>{t(labels[key])}</AppText>
            <AppText
              style={
                compact ? appTypography.subheadStrong : appTypography.title3
              }
              accessibilityLabel={
                describeMissing && nutrient.amount === null
                  ? t('diet.nutrition.missing')
                  : noteDetail === 'compact' && notes.length
                    ? `${nutrient.amount} ${nutrient.unit}, ${notes.join(', ')}`
                    : undefined
              }
            >
              {nutrient.amount ?? '-'}{' '}
              <AppText style={styles.label}>{nutrient.unit}</AppText>
            </AppText>
            {notes.map(note => (
              <AppText
                key={note}
                accessible={noteDetail === 'compact' ? false : undefined}
                accessibilityElementsHidden={
                  noteDetail === 'compact' ? true : undefined
                }
                importantForAccessibility={
                  noteDetail === 'compact' ? 'no' : undefined
                }
                style={styles.note}
              >
                {note}
              </AppText>
            ))}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  nutrients: {
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
    flexDirection: 'row',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: appSpacing.sm,
  },
  nutrient: {
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
    maxWidth: '100%',
    gap: appSpacing.xs,
  },
  compactNutrients: { justifyContent: 'flex-start', columnGap: appSpacing.md },
  compactCell: { flexGrow: 0, gap: appSpacing.micro },
  label: { ...appTypography.subhead, color: appColors.secondary },
  note: { ...appTypography.micro, color: appColors.secondary },
});
