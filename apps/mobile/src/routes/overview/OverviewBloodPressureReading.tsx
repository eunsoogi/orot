import { StyleSheet, View } from 'react-native';
import { AppText as Text } from '../../layout/AppText';
import { appColors } from '../../layout/appColors';
import { formatDate, formatDateTime, formatTime, t } from '../../i18n';
import type { OverviewBloodPressureDetail } from './overviewBloodPressure';
import { overviewMetricStyles } from './overviewMetricStyles';
import { appSpacing } from '../../layout/appSpacing';
import { appFontSizes, appLineHeights } from '../../layout/appTypography';

/** Values are stored unrounded; display rounds to whole mmHg only here. */
export function overviewBloodPressureReadingLabel(
  reading: Pick<OverviewBloodPressureDetail, 'systolic' | 'diastolic'>,
) {
  return t('overview.bloodPressure.readingLabel', {
    systolic: Math.round(reading.systolic),
    diastolic: Math.round(reading.diastolic),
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

/** The pair stays on one line; the unit and measurement time may wrap. The
 * same neutral styling applies to every value. */
export function OverviewBloodPressureReading({
  reading,
  measuredAt,
}: {
  readonly reading: Pick<OverviewBloodPressureDetail, 'systolic' | 'diastolic'>;
  readonly measuredAt: string;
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
          {Math.round(reading.systolic)}
          <Text style={styles.slash}>{'⁠/⁠'}</Text>
          {Math.round(reading.diastolic)}
        </Text>
        <Text style={styles.unit}>mmHg</Text>
      </View>
      <Text testID="overview-blood-pressure-measured-at" style={styles.time}>
        {t('overview.bloodPressure.measuredAt', {
          timestamp: formatDateTime(new Date(measuredAt)),
        })}
      </Text>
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
  time: {
    color: appColors.secondary,
    fontSize: appFontSizes.caption,
    lineHeight: appLineHeights.footnote,
    flexShrink: 1,
  },
});
