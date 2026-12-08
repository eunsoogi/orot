import { StyleSheet, View } from 'react-native';
import { AppText as Text } from '../../layout/AppText';
import { appColors } from '../../layout/appColors';
import { t } from '../../i18n';
import type { ChartData, ChartKind } from './types';

/** Labels for measured series. Blood-pressure ranges use neutral,
 * shape-matched entries: filled systolic, hollow diastolic. */
export function ChartLegend({
  series,
  kind,
  data,
  pressureRange,
  labelsOnly,
}: {
  readonly series: readonly ChartData['series'][number][];
  readonly kind: ChartKind;
  readonly data: ChartData;
  readonly pressureRange: boolean;
  readonly labelsOnly: boolean;
}) {
  return (
    <View style={styles.legend}>
      {series.map(item => (
        <Text
          key={item.id}
          style={
            pressureRange
              ? item.style === 'primary'
                ? styles.systolic
                : styles.diastolic
              : undefined
          }
        >
          {pressureRange ? (item.style === 'primary' ? '● ' : '◇ ') : ''}
          {item.label}
          {kind === 'line' && data.series.length > 1
            ? ` (${t(item.style === 'primary' ? 'chart.solidLine' : 'chart.dashedLine')})`
            : ''}
          {!labelsOnly && item.unit ? ` · ${item.unit}` : ''}
        </Text>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  systolic: { color: appColors.primaryText, fontSize: 12, fontWeight: '600' },
  diastolic: { color: appColors.secondary, fontSize: 12, fontWeight: '600' },
});
