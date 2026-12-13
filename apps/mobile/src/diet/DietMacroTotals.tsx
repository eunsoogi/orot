import type { MealNutritionTotals } from '@orot/domain';
import { StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appTypography } from '../layout/appTypography';
import {
  dietMacroKeys,
  dietNutrientPresentation,
} from './dietNutrientPresentation';

const labels = {
  carbohydrateG: 'diet.overview.carbohydrate',
  proteinG: 'diet.overview.protein',
  fatG: 'diet.overview.fat',
  sugarsG: 'diet.overview.sugar',
} as const;

/** The same four nutrient cells serve the Today widget and a saved meal's totals. */
export function DietMacroTotals({
  totals,
  testIDPrefix,
  describeMissing = false,
}: {
  readonly totals: MealNutritionTotals | null;
  readonly testIDPrefix: string;
  readonly describeMissing?: boolean;
}) {
  return (
    <View style={styles.nutrients}>
      {dietMacroKeys.map(key => {
        const nutrient = dietNutrientPresentation(
          key,
          totals?.[key],
          totals?.mealsWithoutMenu,
        );
        return (
          <View
            key={key}
            style={styles.nutrient}
            testID={`${testIDPrefix}-${key}`}
          >
            <AppText style={styles.label}>{t(labels[key])}</AppText>
            <AppText
              style={appTypography.title3}
              accessibilityLabel={
                describeMissing && nutrient.amount === null
                  ? t('diet.nutrition.missing')
                  : undefined
              }
            >
              {nutrient.amount ?? '-'}{' '}
              <AppText style={styles.label}>{nutrient.unit}</AppText>
            </AppText>
            {nutrient.coverage.map(note => (
              <AppText key={note} style={styles.note}>
                {note}
              </AppText>
            ))}
            {nutrient.estimated ? (
              <AppText style={styles.note}>
                {t('diet.overview.estimated')}
              </AppText>
            ) : null}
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
    flexDirection: 'row',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: appSpacing.sm,
  },
  nutrient: { flexGrow: 1, gap: appSpacing.xs },
  label: { ...appTypography.subhead, color: appColors.secondary },
  note: { ...appTypography.micro, color: appColors.secondary },
});
