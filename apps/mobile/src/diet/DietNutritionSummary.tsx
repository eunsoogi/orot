import {
  displayNutrientValue,
  type MealNutritionTotals,
  type MealNutrientTotal,
} from '@orot/domain';
import { StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { appTypography } from '../layout/appTypography';

const mainNutrients = {
  energyKcal: 'kcal',
  carbohydrateG: 'g',
  proteinG: 'g',
  fatG: 'g',
} as const;
const nutrients = { ...mainNutrients, sugarsG: 'g', sodiumMg: 'mg' } as const;
const numberFormat = new Intl.NumberFormat('ko-KR', {
  maximumFractionDigits: 1,
});

export function dietNutrientSummary(
  key: keyof typeof nutrients,
  total: MealNutrientTotal,
): string {
  if (total.value === null) return `— · ${t('diet.nutrition.missing')}`;
  const parts = [
    `${numberFormat.format(displayNutrientValue(key, total.value))} ${nutrients[key]}`,
  ];
  if (total.counted < total.foods) {
    parts.push(
      t('diet.nutrition.partial', { total: total.foods, count: total.counted }),
    );
  }
  if (total.includesAiEstimate) parts.push(t('diet.nutrition.estimated'));
  return parts.join(' · ');
}

/** Each displayed total carries its own coverage and source status. A photo-only meal has no summary. */
export function DietNutritionSummary({
  totals,
  scope,
}: {
  readonly totals: MealNutritionTotals | null;
  readonly scope: 'meal' | 'day';
}) {
  if (!totals) return null;
  const keys = Object.keys(
    scope === 'meal' ? nutrients : mainNutrients,
  ) as (keyof typeof nutrients)[];

  return (
    <View style={styles.card} testID={`diet-nutrition-${scope}`}>
      <Text accessibilityRole="header" style={appTypography.subheadStrong}>
        {t(
          scope === 'meal'
            ? 'diet.nutrition.mealTotal'
            : 'diet.nutrition.dayTotal',
        )}
      </Text>
      {keys.map(key => (
        <Text key={key} style={appTypography.subhead}>
          {t(`diet.nutrition.${key}`)} {dietNutrientSummary(key, totals[key])}
        </Text>
      ))}
      <Text style={styles.reference}>{t('diet.nutrition.reference')}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: appColors.surface,
    borderRadius: appRadii.card,
    gap: appSpacing.xs,
    padding: appSpacing.lg,
  },
  reference: { ...appTypography.footnote, color: appColors.secondary },
});
