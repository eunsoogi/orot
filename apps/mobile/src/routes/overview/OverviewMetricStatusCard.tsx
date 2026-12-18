import { OverviewWidgetReorderHeader } from './OverviewWidgetReorderGrip';
import { AppText as Text } from '../../layout/AppText';
import { StyleSheet, View } from 'react-native';
import { appSpacing } from '../../layout/appSpacing';
import type { OverviewMetric } from './metricSelection';
import {
  OverviewMetricStatus,
  type OverviewMetricStatusState,
} from './OverviewMetricStatus';
import { OverviewEmptyMetricPlot } from './OverviewEmptyMetricPlot';
import { OverviewReadingValue } from './OverviewReadingValue';
import { OverviewWidgetHeading } from './OverviewWidgetHeading';
import {
  chartMetricUnit,
  overviewMetricSymbol,
  overviewMetricTitle,
} from './overviewMetricPresentation';
import { overviewMetricStyles as styles } from './overviewMetricStyles';

/** Only a settled empty read shows the placeholder grid and missing-reading dash. */
export function OverviewMetricStatusCard({
  metric,
  width,
  state,
  message,
  showMissingReading = false,
}: {
  readonly metric: OverviewMetric;
  readonly width: number | '100%';
  readonly state: OverviewMetricStatusState;
  readonly message: string;
  readonly showMissingReading?: boolean;
}) {
  const unit = chartMetricUnit(metric);
  const missing = unit && state === 'settled' && showMissingReading;
  const status = (
    <OverviewMetricStatus
      metric={metric}
      title={overviewMetricTitle(metric)}
      state={state}
      message={message}
    />
  );
  return (
    <View
      style={[
        unit ? styles.metricStack : [styles.card, styles.metricWidgetShell],
        styles.gridCard,
        local.status,
        { width },
      ]}
      testID={`overview-metric-${metric}`}
    >
      <OverviewWidgetReorderHeader>
        <View
          style={styles.metricSummary}
          testID={`overview-metric-summary-${metric}`}
          accessibilityLabel={overviewMetricTitle(metric)}
          accessible
        >
          <OverviewWidgetHeading
            title={overviewMetricTitle(metric)}
            symbol={unit ? undefined : overviewMetricSymbol(metric)}
          />
          {missing ? (
            <Text
              style={styles.number}
              testID={`overview-metric-missing-${metric}`}
            >
              <OverviewReadingValue
                missing
                formatted={metric === 'sleep' ? unit : `– ${unit}`}
              />
            </Text>
          ) : null}
        </View>
      </OverviewWidgetReorderHeader>
      {missing ? (
        <OverviewEmptyMetricPlot metric={metric}>
          {status}
        </OverviewEmptyMetricPlot>
      ) : (
        status
      )}
    </View>
  );
}

const local = StyleSheet.create({ status: { gap: appSpacing.md } });
