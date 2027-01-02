import { isHeartRateDisplayUnit } from '../../i18n/heartRateDisplay';
import { useColorScheme, useWindowDimensions, View } from 'react-native';
import { useResolvedAppColors } from '../../layout/appColors';
import { usesWholeBpm } from './format';
import { NativeHealthPlotView } from './NativeHealthPlot';
import { nativeHealthPlotInput } from './nativeHealthPlotInput';
import type { ChartAxis, ChartData, ChartKind } from './types';
import { ChartRangeRenderer } from './ChartRangeRenderer';
import { overviewPressureColors } from './OverviewPressureLegend';
import { chartPrimaryColor } from './chartPrimaryColor';
import type { ChartBucketSelect } from './ChartRangeRenderer';

type Props = {
  data: ChartData;
  width: number;
  height: number;
  kind: ChartKind;
  rangeAxis?: ChartAxis;
  lineAxis?: ChartAxis;
  onBarSelect?: ChartBucketSelect;
};
/** Keeps unlike units on independent native plot scales instead of implying an unrequested conversion. */
export function ChartRenderer({
  data,
  width,
  height,
  kind,
  rangeAxis = 'day',
  lineAxis = 'time',
  onBarSelect,
}: Props) {
  const { fontScale } = useWindowDimensions();
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  const palette = useResolvedAppColors();
  const primaryColor = chartPrimaryColor(data, palette, scheme);
  const pressure =
    data.presentation === 'paired-blood-pressure-overview'
      ? overviewPressureColors[scheme]
      : undefined;
  const chartHeight = Math.ceil(height * Math.max(1, fontScale));
  const units = [
    ...new Set(
      data.series.filter(item => item.points.length > 0).map(item => item.unit),
    ),
  ];

  if (width <= 0) return <View style={{ height: chartHeight }} />;
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {units.map((unit, index) => {
        const unitData: ChartData = {
          ...data,
          series: data.series.filter(item => item.unit === unit),
        };
        if (kind === 'range')
          return (
            <ChartRangeRenderer
              key={unit}
              series={unitData.series}
              axis={rangeAxis}
              xWindow={data.xWindow}
              wholeBpm={usesWholeBpm(data.metric, unit, data.presentation)}
              heartRateBpm={
                data.metric === 'heartRate' && isHeartRateDisplayUnit(unit)
              }
              connectDailyMeans={Boolean(pressure)}
              wholeAxis={data.metric === 'bloodPressure'}
              width={width}
              height={chartHeight}
              color={pressure?.systolic ?? primaryColor}
              secondaryColor={
                pressure?.diastolic ??
                (data.metric === 'bloodPressure'
                  ? palette.secondary
                  : undefined)
              }
              contrast={pressure ? palette.background : palette.surface}
              labels={palette.text}
              guideColor={palette.border}
              fontSize={11 * fontScale}
              offsetY={index * chartHeight}
              onSelect={onBarSelect}
            />
          );
        const plot = nativeHealthPlotInput({
          data: unitData,
          kind,
          lineAxis,
          palette,
          scheme,
          fontScale,
        });
        return plot ? (
          <NativeHealthPlotView
            key={unit}
            plot={plot}
            width={width}
            height={chartHeight}
            offsetY={index * chartHeight}
            onSelect={onBarSelect}
          />
        ) : null;
      })}
    </View>
  );
}
