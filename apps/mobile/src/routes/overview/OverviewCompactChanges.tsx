import { useLayoutEffect } from 'react';
import {
  markColdOverview,
  markColdOverviewStepComparison,
} from '../../appEntry/coldOverviewTrace';
import { StyleSheet, View } from 'react-native';
import { t } from '../../i18n';
import { AppText as Text } from '../../layout/AppText';
import { OverviewWidgetStatusLine } from './OverviewWidgetStatusLine';
import { appColors } from '../../layout/appColors';
import { overviewCompactChangeText } from './overviewCompactChangeText';
import type { OverviewMetricProjection } from './metricProjection';
import {
  isOverviewSnapshotMetric,
  type OverviewMetric,
  type OverviewMetricChoice,
} from './metricSelection';
import { overviewMetricStyles as styles } from './overviewMetricStyles';
import { appSpacing } from '../../layout/appSpacing';
import { appTypography } from '../../layout/appTypography';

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
  return keys.flatMap(key => {
    const metric = metrics[key];
    const text = metric && overviewCompactChangeText(metric);
    return metric && text ? [{ choice, metric, text }] : [];
  })[0];
}

/** Render one comparable observation, preferring a visible change over stability. */
export function OverviewCompactChanges({
  selected,
  metrics,
  available,
  initialPending = false,
  failed = false,
  attempt = 0,
  traceAttempt,
  stepsDeferred = false,
}: {
  readonly selected: readonly OverviewMetricChoice[];
  readonly metrics: MetricMap;
  readonly available: boolean;
  readonly initialPending?: boolean;
  /** The section read failed: show the failure now, not after the time-out. */
  readonly failed?: boolean;
  /** The section's explicit re-read count; restarts the shared timing. */
  readonly attempt?: number;
  readonly traceAttempt?: number | undefined;
  readonly stepsDeferred?: boolean;
  readonly stepsPartialEmpty?: boolean;
}) {
  const rows = available
    ? selected.flatMap(choice => comparisonFor(choice, metrics) ?? [])
    : [];
  const winner = rows.find(row => row.text.changed) ?? rows[0];
  const deferredMetric =
    stepsDeferred && winner?.choice === 'steps' ? winner.metric : undefined;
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
  const pending =
    initialPending &&
    rows.length === 0 &&
    selected.some(
      choice => choice === 'heartRate' || isOverviewSnapshotMetric(choice),
    );
  return (
    <View style={compact.section} testID="overview-recent-changes-section">
      <View
        style={[styles.heading, compact.heading]}
        testID="overview-recent-changes-heading"
      >
        <Text
          accessibilityRole="header"
          style={compact.title}
          testID="overview-recent-changes"
        >
          {t('overview.recentChanges')}
        </Text>
      </View>
      <View style={styles.section} testID="overview-recent-changes-content">
        {winner ? (
          <Text
            accessibilityLabel={winner.text.detail}
            style={compact.sentence}
            testID={`overview-recent-change-${winner.choice}`}
          >
            {winner.text.spans.map((span, index) =>
              span.kind === 'evidence' ? (
                <Text
                  key={index}
                  style={compact.evidence}
                  testID="overview-recent-change-evidence"
                >
                  {span.text}
                </Text>
              ) : (
                span.text
              ),
            )}
          </Text>
        ) : null}
        {pending || (rows.length === 0 && (available || failed)) ? (
          <OverviewWidgetStatusLine
            loading={pending}
            failed={failed}
            attempt={attempt}
            settledText={available ? t('overview.noChanges') : undefined}
            loadingText={t('overview.recentChangesLoading')}
            errorText={t('overview.recentChangesError')}
            // The health overview section announces this same read failure.
            announceError={false}
            testID="overview-recent-changes-status"
          />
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
  title: { ...appTypography.sectionLarge, color: appColors.text },
  sentence: {
    flexShrink: 1,
    ...appTypography.title3,
    color: appColors.text,
  },
  evidence: { color: appColors.primaryText },
});
