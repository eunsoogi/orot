import type { ComponentRef, Ref } from 'react';
import { StyleSheet, View, type Text as NativeText } from 'react-native';
import { AppText as Text } from '../../layout/AppText';
import { t } from '../../i18n';
import { appSpacing } from '../../layout/appSpacing';
import { appColors } from '../../layout/appColors';
import { OverviewReadingValue } from './OverviewReadingValue';
import { OverviewReadingSkeleton } from './OverviewReadingSkeleton';
import { OverviewArtifactRetry } from './OverviewArtifactRetry';
import { useOverviewLoadingDisplay } from './useOverviewLoadingDisplay';
import { overviewMetricStyles as overview } from './overviewMetricStyles';
import { useOverviewHeartFirstLayout } from './useOverviewHeartFirstLayout';
import { title, type HeartReading, type Reading } from './overviewHeartReading';

/** One heart panel value row. A pending value follows the shared At a Glance
 * timing: nothing before the delay, the skeleton for at least the minimum,
 * and a failed read after the time-out. A failed row with `onRetry` shows
 * its own message and offers the shared re-read. Only the panel's first
 * pending row names loading (`loadingLabel`), so VoiceOver encounters one
 * loading sentence. */
export function OverviewHeartReadingValue({
  metric,
  reading: source,
  focused = false,
  attempt = 0,
  loadingLabel = true,
  titleRef,
  announceError = true,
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
  /** The stale section already announces the failure; keep the row actionable. */
  readonly announceError?: boolean;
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
  // A retryable row names its failure even when the section owns the alert.
  // Other failed rows show a mark; the panel names those failures once.
  const retryableFailure = reading.status === 'failed' && onRetry !== undefined;
  const empty = reading.status === 'empty';
  const mark = reading.status === 'failed' && !retryableFailure;
  const amount =
    reading.status === 'value'
      ? reading.amount
      : retryableFailure
        ? t('overview.heartRowError', { metric: title(metric) })
        : mark
          ? t('overview.heartRowFailedMark')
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
            accessibilityRole={
              retryableFailure && announceError ? 'alert' : 'status'
            }
            accessibilityLabel={
              reading.status === 'value'
                ? reading.sourceLabel
                : mark
                  ? primary
                    ? t('overview.heartPrimaryFailedLabel', {
                        metric: title(metric),
                      })
                    : t('overview.heartRowFailedLabel')
                  : empty
                    ? `${title(metric)} · ${t('overview.metricEmpty')}`
                    : undefined
            }
            style={
              reading.status === 'value' || mark || empty
                ? [
                    primary
                      ? overview.heartNumber
                      : overview.heartSupportingNumber,
                    (mark || empty) && styles.mark,
                  ]
                : overview.detail
            }
            testID={
              workout
                ? 'overview-workout-heart-rate-result'
                : primary && (reading.status === 'value' || empty)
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
        onRetry={retryableFailure ? onRetry : undefined}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  featured: { gap: appSpacing.xs },
  subrow: { gap: appSpacing.xs },
  reserved: { opacity: 0 },
  mark: { color: appColors.secondary },
  readingLine: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    columnGap: appSpacing.sm,
  },
});
