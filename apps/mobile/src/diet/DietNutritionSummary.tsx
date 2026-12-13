import {
  displayNutrientValue,
  mealNutritionTotals,
  type MealMenuItem,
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

export const dietMacroKeys = [
  'carbohydrateG',
  'proteinG',
  'fatG',
  'sugarsG',
] as const;

const nutrients = {
  energyKcal: 'kcal',
  carbohydrateG: 'g',
  proteinG: 'g',
  fatG: 'g',
  sugarsG: 'g',
  sodiumMg: 'mg',
} as const;
const numberFormat = new Intl.NumberFormat('ko-KR', {
  maximumFractionDigits: 1,
});

export function dietNutrientPresentation(
  key: keyof typeof nutrients,
  total?: MealNutrientTotal,
  mealsWithoutMenu = 0,
) {
  const coverage: string[] = [];
  if (total?.value != null && total.counted < total.foods)
    coverage.push(
      t('diet.nutrition.partial', {
        total: total.foods,
        count: total.counted,
      }),
    );
  if (total?.value != null && mealsWithoutMenu)
    coverage.push(
      t('diet.nutrition.missingMeals', { count: mealsWithoutMenu }),
    );
  return {
    amount:
      total?.value == null
        ? null
        : numberFormat.format(displayNutrientValue(key, total.value)),
    unit: nutrients[key],
    coverage,
    estimated: total?.includesAiEstimate === true,
  };
}

export function dietNutrientSummary(
  key: keyof typeof nutrients,
  total: MealNutrientTotal,
  mealsWithoutMenu = 0,
): string {
  const data = dietNutrientPresentation(key, total, mealsWithoutMenu);
  if (data.amount === null) return `— · ${t('diet.nutrition.missing')}`;
  return [
    `${data.amount} ${data.unit}`,
    ...data.coverage,
    ...(data.estimated ? [t('diet.nutrition.estimated')] : []),
  ].join(' · ');
}

/** Materialize one saved menu's visible and spoken macros from the same eaten portion. */
export function dietMenuMacroRows(item: MealMenuItem) {
  const totals = mealNutritionTotals([item]);
  return totals
    ? dietMacroKeys.map(key => {
        const missing = totals[key].value === null;
        const spoken = missing
          ? t('diet.nutrition.missing')
          : dietNutrientSummary(key, totals[key]);
        return {
          key,
          label: t(`diet.nutrition.${key}`),
          visible: missing ? '—' : spoken,
          spoken,
        };
      })
    : [];
}

/** One saved menu uses the same serving projection and formatting as its totals. */
export function DietMenuNutrition({
  item,
  rows = dietMenuMacroRows(item),
  testID,
}: {
  readonly item: MealMenuItem;
  readonly rows?: ReturnType<typeof dietMenuMacroRows>;
  readonly testID: string;
}) {
  if (!rows.length) return null;
  return (
    <View style={styles.macroRows} testID={testID}>
      {rows.map(({ key, label, visible, spoken }) => (
        <Text
          accessibilityLabel={`${label} ${spoken}`}
          key={key}
          style={styles.macro}
          testID={`${testID}-${key}`}
        >
          {label} {visible}
        </Text>
      ))}
    </View>
  );
}

/** Each displayed total carries its own coverage and source status. A photo-only meal has no summary. */
export function DietNutritionSummary({
  totals,
  scope,
  compact = false,
}: {
  readonly totals: MealNutritionTotals | null;
  readonly scope: 'meal' | 'day';
  readonly compact?: boolean;
}) {
  if (!totals) return null;
  const keys = compact
    ? dietMacroKeys
    : scope === 'meal'
      ? (Object.keys(nutrients) as (keyof typeof nutrients)[])
      : (['energyKcal', ...dietMacroKeys] as const);

  return (
    <View
      style={compact ? styles.inline : styles.card}
      testID={`diet-nutrition-${scope}`}
    >
      <Text accessibilityRole="header" style={appTypography.subheadStrong}>
        {t(
          scope === 'meal'
            ? 'diet.nutrition.mealTotal'
            : 'diet.nutrition.dayTotal',
        )}
      </Text>
      <View style={compact ? styles.macroRows : styles.inline}>
        {keys.map(key => (
          <Text
            key={key}
            style={compact ? styles.macro : appTypography.subhead}
          >
            {t(`diet.nutrition.${key}`)}{' '}
            {dietNutrientSummary(key, totals[key], totals.mealsWithoutMenu)}
          </Text>
        ))}
      </View>
      {compact ? null : (
        <Text style={styles.reference}>{t('diet.nutrition.reference')}</Text>
      )}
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
  inline: { gap: appSpacing.xs },
  macroRows: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: appSpacing.sm,
    rowGap: appSpacing.xs,
  },
  macro: { ...appTypography.footnote, color: appColors.secondary },
  reference: { ...appTypography.footnote, color: appColors.secondary },
});
