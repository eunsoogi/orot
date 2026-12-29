import {
  HealthRecordsMonthChartPanel,
  type HealthRecordsMonthChartInput,
} from './HealthRecordsMonthChartPanel';
import { StyleSheet, View } from 'react-native';
import type { HealthObservation } from '@orot/domain';
import { HealthRecordsWorkoutMonthHeartRate } from './HealthRecordsWorkoutMonthHeartRate';
import { HealthRecordsSleepChart } from './HealthRecordsSleepChart';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { AppSymbol } from '../layout/AppSymbol';
import { appColors } from '../layout/appColors';
import { t } from '../i18n';
import { healthRecordCategoryPresentation } from './healthRecordCategoryPresentation';
import { HealthRecordsCategoryCharts } from './HealthRecordsCategoryCharts';
import { HealthRecordsCategoryHeading } from './HealthRecordsCategoryHeading';
import type {
  HealthObservationCategory,
  HealthRecordsDetailSelection,
} from './healthRecordsLibraryModel';
import {
  healthRecordCategoryTitle,
  filterObservationsFrom,
  healthRecordPeriodStart,
} from './healthRecordsLibraryModel';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes, appLineHeights } from '../layout/appTypography';

interface HealthRecordsCategoryCardProps {
  readonly category: HealthObservationCategory;
  readonly hasMore?: boolean;
  /** Start of the loaded month, so rows on screen outlive a new day or timezone. */
  readonly monthStart?: string;
  /** Timezone whose midnight is `monthStart`; the native workout read checks both together. */
  readonly monthTimeZone?: string;
  readonly monthChart?: HealthRecordsMonthChartInput;
  readonly workoutMonthSelected?: boolean;
  readonly loadState: 'loading' | 'ready' | 'failed';
  readonly observations: readonly HealthObservation[];
  readonly onOpenDetail: (selection: HealthRecordsDetailSelection) => void;
}

/** Keeps bounded charts primary and leaves raw values and provenance in the detail route. */
export function HealthRecordsCategoryCard({
  category,
  hasMore = false,
  loadState,
  observations,
  onOpenDetail,
  monthChart,
  monthStart,
  monthTimeZone,
  workoutMonthSelected = false,
}: HealthRecordsCategoryCardProps) {
  const title = healthRecordCategoryTitle(category);
  const appearance = healthRecordCategoryPresentation[category];
  const now = new Date();
  const recentObservations = filterObservationsFrom(
    observations,
    monthStart
      ? new Date(monthStart)
      : healthRecordPeriodStart('month', now.toISOString()),
    now.toISOString(),
  );

  return (
    <View style={styles.card} testID={'health-record-category-' + category}>
      <HealthRecordsCategoryHeading
        icon={
          <View
            style={[styles.icon, { backgroundColor: appearance.background }]}
          >
            <AppSymbol name={appearance.symbol} color={appearance.color} />
          </View>
        }
        action={
          <AppButton
            accessibilityHint={t('healthRecords.detailHint', { title })}
            onPress={() => onOpenDetail({ category, period: 'month' })}
            testID={'health-record-open-detail-' + category}
            title={t('healthRecords.detail')}
            variant="secondary"
          />
        }
        body={
          <>
            {recentObservations.length === 0 &&
            (!monthChart || category === 'other') ? (
              <Text
                style={styles.eventSummary}
                testID={'health-record-category-empty-' + category}
              >
                {loadState === 'loading'
                  ? t('healthRecords.loading')
                  : loadState === 'failed'
                    ? t('healthRecords.error')
                    : t(
                        hasMore
                          ? 'healthRecords.categoryNotLoaded'
                          : 'healthRecords.categoryEmpty',
                        { title },
                      )}
              </Text>
            ) : null}
            {monthChart && category !== 'other' ? (
              <HealthRecordsMonthChartPanel
                category={category}
                {...monthChart}
              />
            ) : recentObservations.length > 0 && category === 'sleep' ? (
              <HealthRecordsSleepChart
                observations={recentObservations}
                hasMore={hasMore}
                loadState={loadState}
                now={now}
              />
            ) : recentObservations.length > 0 && category !== 'other' ? (
              <HealthRecordsCategoryCharts
                category={category}
                observations={recentObservations}
                hasMore={hasMore}
                loadState={loadState}
              />
            ) : null}
            {category === 'workouts' &&
            workoutMonthSelected &&
            monthChart &&
            monthTimeZone ? (
              <HealthRecordsWorkoutMonthHeartRate
                key={
                  monthChart.window.fromInclusive +
                  '/' +
                  monthChart.window.toInclusive
                }
                window={monthChart.window}
                timeZone={monthTimeZone}
                refreshRevision={monthChart.refreshRevision}
              />
            ) : null}
          </>
        }
      >
        <Text accessibilityRole="header" style={styles.title}>
          {title}
        </Text>
      </HealthRecordsCategoryHeading>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: appColors.surface,
    borderRadius: appRadii.card,
    // Filled surfaces group saved records; controls and state boundaries stay separate.
    borderWidth: 0,
    gap: appSpacing.lg,
    padding: appSpacing.lg,
  },
  icon: {
    alignItems: 'center',
    backgroundColor: appColors.dangerSurface,
    borderRadius: appRadii.control,
    height: 52,
    justifyContent: 'center',
    width: 52,
  },
  title: {
    color: appColors.text,
    fontSize: appFontSizes.headline,
    fontWeight: '700',
  },
  eventSummary: {
    color: appColors.text,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.subhead,
    borderTopColor: appColors.border,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: appSpacing.lg,
  },
});
