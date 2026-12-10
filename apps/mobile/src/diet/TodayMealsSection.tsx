import { StyleSheet, View } from 'react-native';
import { dayNutritionTotals, displayNutrientValue } from '@orot/domain';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { appTypography } from '../layout/appTypography';
import { localDateKey, useDietRepository, useDietSession } from './dietSession';
import { useDietDay } from './useDietDay';
import { useLocalToday } from './useLocalToday';

const nutrients = [
  ['carbohydrateG', 'diet.overview.carbohydrate'],
  ['proteinG', 'diet.overview.protein'],
  ['fatG', 'diet.overview.fat'],
  ['sugarsG', 'diet.overview.sugar'],
] as const;

export function TodayMealsSection({
  compact,
  onOpenDiet,
}: {
  readonly compact: boolean;
  /** The owning route calls prepare only when its visible navigation action can proceed. */
  readonly onOpenDiet: (prepare: () => void) => void;
}) {
  const today = useLocalToday();
  const repository = useDietRepository();
  const [{ revision }, session] = useDietSession();
  const { state } = useDietDay(repository, today, revision);
  const totals =
    state.status === 'ready' && state.date === today
      ? dayNutritionTotals(state.day.meals.map(({ meal }) => meal))
      : null;
  const go = (add: boolean) =>
    onOpenDiet(() =>
      session.update({ date: localDateKey(), pendingOverviewAdd: add }),
    );

  return (
    <View style={styles.section} testID="overview-today-meals">
      <View style={styles.heading}>
        <AppText accessibilityRole="header" style={appTypography.sectionLarge}>
          {t('diet.overview.today')}
        </AppText>
        <AppButton
          variant="text"
          size="compact"
          title={t('diet.overview.open')}
          onPress={() => go(false)}
        />
      </View>
      <View style={[styles.content, compact && styles.contentCompact]}>
        <View style={styles.nutrients}>
          {nutrients.map(([key, label]) => {
            const total = totals?.[key];
            const value = total?.value;
            const partial =
              total != null && total.counted > 0 && total.counted < total.foods;
            const estimate = total?.includesAiEstimate;
            const detail = [
              estimate && t('diet.overview.estimated'),
              partial && t('diet.overview.partial'),
            ]
              .filter(Boolean)
              .join(' · ');
            const amount =
              value == null ? '-' : displayNutrientValue(key, value);
            return (
              <View
                key={key}
                style={styles.nutrient}
                testID={`overview-meal-${key}`}
              >
                <AppText style={styles.label}>{t(label)}</AppText>
                <AppText style={appTypography.title3}>
                  {amount} <AppText style={styles.label}>g</AppText>
                </AppText>
                {detail ? (
                  <AppText style={styles.note}>{detail}</AppText>
                ) : null}
              </View>
            );
          })}
        </View>
        <AppButton
          title={t('diet.overview.add')}
          onPress={() => go(true)}
          style={[styles.add, compact && styles.addCompact]}
          testID="overview-today-meals-add"
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: appSpacing.md },
  heading: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
  },
  content: { gap: appSpacing.md },
  contentCompact: { flexDirection: 'row', alignItems: 'flex-end' },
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
  add: { alignSelf: 'stretch', borderRadius: appRadii.full },
  addCompact: { alignSelf: 'flex-end', flexShrink: 0 },
});
