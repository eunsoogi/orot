import { StyleSheet, View } from 'react-native';
import { dayNutritionTotals } from '@orot/domain';
import { t } from '../i18n';
import { TodayMealsAction } from './TodayMealsAction';
import { dietNutrientPresentation } from './DietNutritionSummary';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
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
  const { dayCurrent, state } = useDietDay(repository, today, revision, {
    offer: session,
    protectReady: true,
  });
  const totals =
    state.status === 'ready' && state.date === today && dayCurrent()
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
        <TodayMealsAction onPress={() => go(false)} />
      </View>
      <View style={[styles.content, compact && styles.contentCompact]}>
        <View style={styles.nutrients}>
          {nutrients.map(([key, label]) => {
            const nutrient = dietNutrientPresentation(
              key,
              totals?.[key],
              totals?.mealsWithoutMenu,
            );
            return (
              <View
                key={key}
                style={styles.nutrient}
                testID={`overview-meal-${key}`}
              >
                <AppText style={styles.label}>{t(label)}</AppText>
                <AppText style={appTypography.title3}>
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
        <TodayMealsAction add compact={compact} onPress={() => go(true)} />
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
});
