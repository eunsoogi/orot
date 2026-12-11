import { StyleSheet, View } from 'react-native';
import { t } from '../../i18n';
import { AppText as Text } from '../../layout/AppText';
import { appColors } from '../../layout/appColors';
import { appSpacing } from '../../layout/appSpacing';
import { title } from './overviewHeartReading';
import { OverviewReadingValue } from './OverviewReadingValue';
import { overviewMetricStyles as overview } from './overviewMetricStyles';

const secondaryMetrics = [
  'restingHeartRate',
  'walkingHeartRate',
  'workoutHeartRate',
] as const;

/** Display-only state: every source has settled empty, so no pending or retry row lives here. */
export function OverviewHeartEmptyReadings() {
  const empty = t('overview.metricEmpty');
  return (
    <View style={styles.readings} testID="overview-heart-empty-readings">
      <Text
        accessibilityLabel={`${title('heartRate')} · ${empty}`}
        style={[overview.heartNumber, styles.missing]}
      >
        –<OverviewReadingValue formatted=" BPM" />
      </Text>
      {secondaryMetrics.map(metric => (
        <View
          key={metric}
          accessible
          accessibilityLabel={`${title(metric)} · ${empty}`}
          style={styles.row}
        >
          <Text style={overview.widgetRowTitle}>{title(metric)}</Text>
          <Text style={[overview.heartSupportingNumber, styles.missing]}>
            – BPM
          </Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  readings: { gap: appSpacing.md },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    gap: appSpacing.sm,
  },
  missing: { color: appColors.secondary },
});
