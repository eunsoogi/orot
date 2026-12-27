import type { MealNutritionTotals } from '@orot/domain';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appTypography } from '../layout/appTypography';
import { readingValueStyles } from '../layout/readingValueStyles';
import {
  dietCompactNutrientNotes,
  dietNutrientKeys,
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

/** Today, saved meals, menu items and the food form share these cells: calories
 * alone on the first row, the five other values on a second row that wraps. */
export function DietMacroTotals({
  totals,
  testIDPrefix,
  describeMissing = false,
  noteDetail = 'full',
  renderEditValue,
}: {
  readonly totals: MealNutritionTotals | null;
  readonly testIDPrefix: string;
  readonly describeMissing?: boolean;
  readonly noteDetail?: 'full' | 'compact';
  /** Forms may keep the same metric geometry without parsing display totals. */
  readonly renderEditValue?: (
    key: keyof typeof labels,
    unit: string,
  ) => ReactNode;
}) {
  const [energy, ...others] = dietNutrientKeys.map(key => {
    const headline = key === 'energyKcal';
    const nutrient = dietNutrientPresentation(key, totals?.[key]);
    const notes = dietCompactNutrientNotes(nutrient);
    return (
      <View key={key} style={styles.nutrient} testID={`${testIDPrefix}-${key}`}>
        {renderEditValue ? (
          renderEditValue(key, nutrient.unit)
        ) : (
          <>
            <AppText style={styles.label}>{t(labels[key])}</AppText>
            <AppText
              style={
                headline ? readingValueStyles.number : appTypography.title3
              }
              accessibilityLabel={
                describeMissing && nutrient.amount === null
                  ? t('diet.nutrition.missing')
                  : noteDetail === 'compact' && notes.length
                    ? `${nutrient.amount} ${nutrient.unit}, ${notes.join(', ')}`
                    : undefined
              }
            >
              {nutrient.amount ?? '-'}
              {headline ? null : ' '}
              <AppText
                style={headline ? readingValueStyles.unit : styles.label}
              >
                {/* A widget draws the space before a unit in the unit's size. */}
                {headline ? ` ${nutrient.unit}` : nutrient.unit}
              </AppText>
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
          </>
        )}
      </View>
    );
  });

  // A row never scrolls sideways or shrinks its text: on a narrow screen or
  // with large text the second row continues on a further line instead.
  return (
    <View style={styles.totals}>
      <View style={styles.row}>{energy}</View>
      <View style={styles.row}>{others}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  totals: { flexGrow: 1, flexShrink: 1, minWidth: 0, gap: appSpacing.sm },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: appSpacing.sm },
  nutrient: {
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
    maxWidth: '100%',
    gap: appSpacing.xs,
  },
  label: { ...appTypography.subhead, color: appColors.secondary },
  note: { ...appTypography.micro, color: appColors.secondary },
});
