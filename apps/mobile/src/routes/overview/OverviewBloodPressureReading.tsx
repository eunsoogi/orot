import { StyleSheet, View } from 'react-native';
import { AppText as Text } from '../../layout/AppText';
import { appColors } from '../../layout/appColors';
import { formatDate, formatTime, t } from '../../i18n';
import type { OverviewBloodPressureDetail } from './overviewBloodPressure';
import { formatHealthMeasurementAmount } from '../../i18n/healthMeasurementDisplay';
import { overviewMetricStyles } from './overviewMetricStyles';
import { appSpacing } from '../../layout/appSpacing';
import { appFontSizes } from '../../layout/appTypography';

/** Values are stored unrounded; display rounds to whole mmHg only here. */
export function overviewBloodPressureReadingLabel(
  reading: Pick<OverviewBloodPressureDetail, 'systolic' | 'diastolic'>,
) {
  return t('overview.bloodPressure.readingLabel', {
    systolic: formatHealthMeasurementAmount(reading.systolic, 0),
    diastolic: formatHealthMeasurementAmount(reading.diastolic, 0),
  });
}

/** Read as words, never as "128 slash 82", a fraction or a date. */
export function overviewBloodPressureAccessibilityLabel(
  title: string,
  reading: Pick<OverviewBloodPressureDetail, 'systolic' | 'diastolic'>,
  measuredAt: string,
) {
  const instant = new Date(measuredAt);
  return t('overview.bloodPressure.summaryLabel', {
    title,
    date: formatDate(instant),
    reading: overviewBloodPressureReadingLabel(reading),
    time: formatTime(instant),
  });
}

/** Keep the visual reading compact; the summary label still announces when
 * this pair was measured. */
export function OverviewBloodPressureReading({
  reading,
}: {
  readonly reading: Pick<OverviewBloodPressureDetail, 'systolic' | 'diastolic'>;
}) {
  return (
    <View testID="overview-blood-pressure-reading">
      <View style={styles.row}>
        <Text
          testID="overview-blood-pressure-pair"
          style={overviewMetricStyles.number}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.55}
          // eslint-disable-next-line orot-design/no-dynamic-type-clamping -- 38pt reading; 1.5x (57pt) exceeds body text at 200% and still fits the widget with adjustsFontSizeToFit.
          maxFontSizeMultiplier={1.5}
        >
          {formatHealthMeasurementAmount(reading.systolic, 0)}
          <Text style={styles.slash}>{'⁠/⁠'}</Text>
          {formatHealthMeasurementAmount(reading.diastolic, 0)}
        </Text>
        <Text style={styles.unit}>mmHg</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    columnGap: appSpacing.tight,
    rowGap: appSpacing.micro,
  },
  slash: { color: appColors.secondary, fontWeight: '500' },
  unit: {
    color: appColors.secondary,
    fontSize: appFontSizes.title1,
    fontWeight: '400',
  },
});
