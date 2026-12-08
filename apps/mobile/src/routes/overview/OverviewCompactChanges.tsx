import { useLayoutEffect } from 'react';
import {
  markColdOverview,
  markColdOverviewStepComparison,
} from '../../appEntry/coldOverviewTrace';
import { StyleSheet, View } from 'react-native';
import { t } from '../../i18n';
import { AppSymbol } from '../../layout/AppSymbol';
import { AppText as Text } from '../../layout/AppText';
import { PulsingSkeleton } from '../../layout/PulsingSkeleton';
import { appColors } from '../../layout/appColors';
import { overviewCompactChangeText } from './overviewCompactChangeText';
import { overviewBloodPressureSkippedNote } from './overviewBloodPressureChange';
import { OverviewCompactChangeNote } from './OverviewCompactChangeNote';
import type { OverviewMetricProjection } from './metricProjection';
import {
  isOverviewSnapshotMetric,
  type OverviewMetric,
  type OverviewMetricChoice,
} from './metricSelection';
import { overviewMetricStyles as styles } from './overviewMetricStyles';
import { appSpacing } from '../../layout/appSpacing';
import { appFontSizes } from '../../layout/appTypography';
import { appRadii } from '../../layout/appRadii';

type MetricMap = Readonly<
  Partial<Record<OverviewMetric, OverviewMetricProjection>>
>;

/** Each visible widget supplies at most one existing, bounded comparison. */
function comparisonFor(choice: OverviewMetricChoice, metrics: MetricMap) {
  const keys: readonly OverviewMetric[] =
    choice === 'heartRate'
      ? ['restingHeartRate', 'heartRate', 'walkingHeartRate']
      : isOverviewSnapshotMetric(choice)
        ? [choice]
        : [];
  return keys
    .map(key => metrics[key])
    .find(
      metric =>
        metric?.comparison &&
        Number.isFinite(metric.comparison.recent) &&
        Number.isFinite(metric.comparison.previous),
    );
}

const symbols = {
  sleep: 'moon',
  heartRate: 'heart',
  restingHeartRate: 'heart',
  walkingHeartRate: 'heart',
  bodyMass: 'scalemass',
  steps: 'figure.walk',
  workouts: 'figure.run',
  bloodPressure: 'gauge',
} as const;

/** Keeps recorded-day averages and partial coverage available without a second chart or card. */
export function OverviewCompactChanges({
  selected,
  metrics,
  available,
  initialPending = false,
  traceAttempt,
  stepsDeferred = false,
  stepsPartialEmpty = false,
}: {
  readonly selected: readonly OverviewMetricChoice[];
  readonly metrics: MetricMap;
  readonly available: boolean;
  readonly initialPending?: boolean;
  readonly traceAttempt?: number | undefined;
  readonly stepsDeferred?: boolean;
  readonly stepsPartialEmpty?: boolean;
}) {
  const rows = available
    ? selected.flatMap(choice => {
        const metric = comparisonFor(choice, metrics);
        return metric?.comparison
          ? [{ choice, metric, change: metric.comparison }]
          : [];
      })
    : [];
  // A deferred Steps result has its own physical read.
  const deferredMetric = stepsDeferred
    ? rows.find(row => row.choice === 'steps')?.metric
    : undefined;
  useLayoutEffect(() => {
    if (deferredMetric) markColdOverviewStepComparison(deferredMetric);
  }, [deferredMetric]);
  const hasChartRows = rows.some(
    row => !stepsDeferred || row.choice !== 'steps',
  );
  useLayoutEffect(() => {
    if (hasChartRows && traceAttempt !== undefined)
      markColdOverview('recentChanges', 'commit', 'ready', traceAttempt);
  }, [hasChartRows, traceAttempt]);
  // Step evidence that exists but cannot be compared (a shown value without a
  // comparison, or a settled read whose records could not be assigned to any
  // day) gets a short Walking row, so it does not disappear silently while
  // other rows are listed. No step records at all keeps the prior behavior,
  // and with no comparable row the section-wide empty copy explains it.
  const stepsUnavailable =
    rows.length > 0 &&
    selected.includes('steps') &&
    (metrics.steps !== undefined || stepsPartialEmpty) &&
    !rows.some(row => row.choice === 'steps');
  // Like Steps: a shown pressure value that is not compared gets a short
  // note, only beside other comparison rows.
  const pressureSkipped = selected.includes('bloodPressure')
    ? metrics.bloodPressure?.bloodPressure?.comparisonSkipped
    : undefined;
  const placeholders =
    initialPending && rows.length === 0
      ? selected.filter(
          choice => choice === 'heartRate' || isOverviewSnapshotMetric(choice),
        )
      : [];
  return (
    <View style={compact.section} testID="overview-recent-changes-section">
      <View
        style={[styles.heading, compact.heading]}
        testID="overview-recent-changes-heading"
      >
        <Text
          accessibilityRole="header"
          style={styles.title}
          testID="overview-recent-changes"
        >
          {t('overview.recentChanges')}
        </Text>
        {rows.length > 0 ? (
          <Text style={compact.caption}>
            {t('overview.recentChangesPeriod')}
          </Text>
        ) : null}
      </View>
      <View style={styles.section} testID="overview-recent-changes-content">
        {rows.map(({ choice, metric, change }) => {
          const { label, movement, detail } = overviewCompactChangeText(
            metric,
            change,
          );
          return (
            <View
              key={choice}
              accessible
              accessibilityRole="text"
              accessibilityLabel={detail}
              style={compact.row}
              testID={`overview-recent-change-${choice}`}
            >
              <AppSymbol
                name={symbols[metric.metric]}
                size={20}
                color={appColors.secondary}
              />
              <Text style={compact.sentence}>
                {label} <Text style={compact.change}>{movement}</Text>
              </Text>
            </View>
          );
        })}
        {stepsUnavailable ? (
          <OverviewCompactChangeNote
            symbol={symbols.steps}
            testID="overview-recent-change-steps-unavailable"
            text={t('overview.recentChangesStepsUnavailable')}
          />
        ) : null}
        {pressureSkipped && rows.length > 0 ? (
          <OverviewCompactChangeNote
            symbol={symbols.bloodPressure}
            testID="overview-recent-change-bloodPressure-unavailable"
            text={overviewBloodPressureSkippedNote(pressureSkipped)}
          />
        ) : null}
        {placeholders.length > 0 ? (
          <View
            accessible
            accessibilityRole="status"
            accessibilityLabel={t('overview.recentChangesLoading')}
          >
            <PulsingSkeleton testID="overview-recent-changes-skeleton">
              <View style={styles.section}>
                {placeholders.map(choice => (
                  <View key={choice} style={compact.row}>
                    <View style={compact.iconPlaceholder} />
                    <View style={compact.textPlaceholder} />
                  </View>
                ))}
              </View>
            </PulsingSkeleton>
          </View>
        ) : available && rows.length === 0 ? (
          <Text>{t('overview.noChanges')}</Text>
        ) : null}
      </View>
    </View>
  );
}

const compact = StyleSheet.create({
  section: { gap: appSpacing.xs },
  // This heading has no touch control. Keep its text reflow but not the
  // widgets' 44pt edit-button height, which leaves blank space below the title.
  heading: { minHeight: 0 },
  caption: {
    color: appColors.secondary,
    fontSize: appFontSizes.footnote,
    flexShrink: 1,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: appSpacing.md,
    minHeight: 32,
  },
  iconPlaceholder: {
    backgroundColor: appColors.border,
    borderRadius: appRadii.xs,
    width: 20,
    height: 20,
  },
  textPlaceholder: {
    backgroundColor: appColors.border,
    borderRadius: appRadii.xs,
    width: '58%',
    height: 14,
  },
  sentence: {
    flexShrink: 1,
    fontSize: appFontSizes.callout,
    color: appColors.text,
  },
  change: { fontWeight: '600' },
});
