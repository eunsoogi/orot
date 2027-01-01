import { useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { dayNutritionTotals } from '@orot/domain';
import { t } from '../i18n';
import { TodayMealsAction } from './TodayMealsAction';
import { DietMacroTotals } from './DietMacroTotals';
import { AppText } from '../layout/AppText';
import { appSpacing } from '../layout/appSpacing';
import { appTypography } from '../layout/appTypography';
import { localDateKey, useDietRepository, useDietSession } from './dietSession';
import { useDietDay } from './useDietDay';
import { useStoredFirstDisplay } from '../routes/overview/storedFirstDisplay';
import { useLocalToday } from './useLocalToday';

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
  const read =
    state.status === 'ready' && state.date === today && dayCurrent()
      ? dayNutritionTotals(state.day.meals.map(({ meal }) => meal))
      : undefined;
  // Until the first own answer, show what the snapshot of the charts held.
  const stored = useStoredFirstDisplay();
  const first = useRef<number | undefined>(revision);
  useEffect(() => {
    if (read !== undefined || revision !== first.current)
      first.current = undefined;
  }, [read, revision]);
  const totals =
    read === undefined && first.current === revision && stored?.date === today
      ? (stored.meals ?? null)
      : (read ?? null);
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
        <DietMacroTotals totals={totals} testIDPrefix="overview-meal" />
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
});
