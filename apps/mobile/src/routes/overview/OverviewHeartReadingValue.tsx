import type { ComponentRef, Ref } from 'react';
import { StyleSheet, View, type Text as NativeText } from 'react-native';
import { AppText as Text } from '../../layout/AppText';
import { t } from '../../i18n';
import { appColors } from '../../layout/appColors';
import { appSpacing } from '../../layout/appSpacing';
import { OverviewReadingValue } from './OverviewReadingValue';
import { OverviewReadingSkeleton } from './OverviewReadingSkeleton';
import { OverviewArtifactRetry } from './OverviewArtifactRetry';
import { useOverviewLoadingDisplay } from './useOverviewLoadingDisplay';
import { overviewMetricStyles as overview } from './overviewMetricStyles';
import { useOverviewHeartFirstLayout } from './useOverviewHeartFirstLayout';
import { title, type HeartReading, type Reading } from './overviewHeartReading';

/** One heart panel value row. A pending value follows the shared At a Glance
 * timing: nothing before the delay, the skeleton for at least the minimum,
 * and a failed read after the time-out. Only a row whose read the panel owns
 * (`onRetry`) announces that failure and offers the shared re-read; the
 * section announces its own read. Loading is never announced, and only the
 * panel's first pending row names it (`loadingLabel`), so VoiceOver passes
 * one loading sentence instead of four. */
export function OverviewHeartReadingValue({
  metric,
  reading: source,
  focused = false,
  attempt = 0,
  loadingLabel = true,
  titleRef,
  onRetry,
}: {
  readonly metric: HeartReading;
  readonly focused?: boolean;
  readonly reading: Reading;
  /** Restart the shared timing when the owner reads again. */
  readonly attempt?: number;
  /** Whether this row's skeleton reads the loading sentence. */
  readonly loadingLabel?: boolean;
  /** The row title, where focus lands after the row's re-read. */
  readonly titleRef?: Ref<ComponentRef<typeof NativeText>>;
  readonly onRetry?: () => void;
}) {
  const display = useOverviewLoadingDisplay(
    source.status === 'loading',
    attempt,
  );
  const timedOut = display === 'timed-out';
  const reading: Reading = timedOut ? { status: 'failed' } : source;
  const pending = display === 'reserved' || display === 'loading';
  const primary = metric === 'heartRate';
  const workout = metric === 'workoutHeartRate';
  const onTextLayout = useOverviewHeartFirstLayout(
    workout ? 'workout' : 'ordinary',
    focused && (primary || workout),
    !pending && reading.status === 'value',
  );
  // The panel's own alert names its row, unlike the section's alert.
  const rowAlert = timedOut && onRetry !== undefined;
  const empty = reading.status === 'empty';
  const amount =
    reading.status === 'value'
      ? reading.amount
      : rowAlert
        ? t('overview.heartRowError', { metric: title(metric) })
        : reading.status === 'failed'
          ? t('overview.metricError')
          : reading.status === 'unavailable'
            ? t('overview.workoutHeartUnavailable')
            : reading.status === 'loading'
              ? t('healthRecords.loading')
              : '– BPM';
  return (
    <View
      testID={`overview-metric-${metric}`}
      style={primary ? styles.featured : styles.subrow}
    >
      <View style={!primary && styles.readingLine}>
        {!primary && (
          <Text ref={titleRef} style={overview.widgetRowTitle}>
            {title(metric)}
          </Text>
        )}
        {pending ? (
          // Before the delay keep the row's height but show and read nothing.
          <View
            style={display === 'reserved' && styles.reserved}
            accessibilityElementsHidden={display === 'reserved'}
            importantForAccessibility={
              display === 'reserved' ? 'no-hide-descendants' : 'auto'
            }
          >
            {/* Without a label the skeleton is not an accessibility element. */}
            <OverviewReadingSkeleton
              metric={metric}
              large={primary}
              label={loadingLabel ? t('healthRecords.loading') : undefined}
            />
          </View>
        ) : (
          <Text
            onTextLayout={onTextLayout}
            accessibilityRole={rowAlert ? 'alert' : 'status'}
            accessibilityLabel={
              reading.status === 'value'
                ? reading.sourceLabel
                : empty
                  ? `${title(metric)} · ${t('overview.metricEmpty')}`
                  : undefined
            }
            style={[
              reading.status === 'value' || empty
                ? primary
                  ? overview.heartNumber
                  : overview.heartSupportingNumber
                : overview.detail,
              empty && styles.missing,
            ]}
            testID={
              workout
                ? 'overview-workout-heart-rate-result'
                : primary && reading.status === 'value'
                  ? 'overview-fixture-ordinary-heart-value'
                  : undefined
            }
          >
            {primary && (reading.status === 'value' || empty) ? (
              <OverviewReadingValue formatted={amount} missing={empty} />
            ) : (
              amount
            )}
          </Text>
        )}
      </View>
      <OverviewArtifactRetry
        testID={`overview-metric-${metric}`}
        onRetry={timedOut ? onRetry : undefined}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  missing: { color: appColors.secondary },
  featured: { gap: appSpacing.xs },
  subrow: { gap: appSpacing.xs },
  reserved: { opacity: 0 },
  readingLine: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    columnGap: appSpacing.sm,
  },
});
