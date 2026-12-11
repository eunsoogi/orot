import { StyleSheet, useColorScheme, View } from 'react-native';
import { t } from '../../i18n';
import { AppText as Text } from '../../layout/AppText';
import { appColors } from '../../layout/appColors';
import { appRadii } from '../../layout/appRadii';
import { appSpacing } from '../../layout/appSpacing';
import { appFontSizes } from '../../layout/appTypography';

/* eslint-disable orot-design/no-raw-color-literals -- Static, theme-specific series hues identify pressure components, never danger or severity. */
export const overviewPressureColors = {
  light: { systolic: '#963d62', diastolic: '#2c5b8b' },
  dark: { systolic: '#efa2c0', diastolic: '#a1c7fa' },
} as const;
/* eslint-enable orot-design/no-raw-color-literals */

/** Shared by measured and empty Overview pressure plots. */
export function OverviewPressureLegend() {
  const colors =
    overviewPressureColors[useColorScheme() === 'dark' ? 'dark' : 'light'];
  return (
    <View style={styles.row} testID="overview-pressure-chart-legend">
      <View style={styles.series}>
        <View style={styles.item}>
          <View style={[styles.dot, { backgroundColor: colors.systolic }]} />
          <Text style={styles.label}>
            {t('healthkit.bloodPressure.component.systolic')}
          </Text>
        </View>
        <View style={styles.item}>
          <View style={[styles.square, { borderColor: colors.diastolic }]} />
          <Text style={styles.label}>
            {t('healthkit.bloodPressure.component.diastolic')}
          </Text>
        </View>
      </View>
      <Text style={styles.label}>{t('chart.measurementGap')}</Text>
    </View>
  );
}

const markerSize = 7;

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: appSpacing.xs,
  },
  series: { flexDirection: 'row', flexWrap: 'wrap', gap: appSpacing.sm },
  item: { flexDirection: 'row', alignItems: 'center', gap: appSpacing.xs },
  dot: { width: markerSize, height: markerSize, borderRadius: markerSize / 2 },
  square: {
    width: markerSize,
    height: markerSize,
    borderWidth: 1.5,
    borderRadius: appRadii.xxs,
  },
  label: { color: appColors.secondary, fontSize: appFontSizes.caption },
});
