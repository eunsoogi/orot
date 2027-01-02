import type { ResolvedAppColors } from '../../layout/appColors';
import { chartPrimaryColor } from './chartPrimaryColor';
import { chartRows, lineSegments } from './model';
import { placeChartWindow } from './chartWindowPositions';
import {
  formatChartTick,
  formatChartTimeTick,
  nativeAxisLabelFormat,
} from './format';
import type { ChartAxis, ChartData } from './types';

/** Only measured values and existing bare window rows cross the native bridge.
 * The native renderer, not the record owner or a sampled fixture, determines
 * the display scale and mark placement. Selection identity never uses labels. */
export function nativeHealthPlotInput({
  data,
  kind,
  lineAxis,
  palette,
  scheme,
  fontScale,
}: {
  data: ChartData;
  kind: 'line' | 'bar';
  lineAxis: ChartAxis;
  palette: ResolvedAppColors;
  scheme: 'light' | 'dark';
  fontScale: number;
}) {
  const unit = data.series[0]?.unit;
  if (unit === undefined) return null;
  const line = kind === 'line' ? lineSegments(data, lineAxis) : undefined;
  const rows = placeChartWindow(
    line?.rows ?? chartRows(data, 'day'),
    data.xWindow,
    kind === 'bar' ? 'day' : 'time',
  );
  if (!rows.length) return null;
  const cardless = data.presentation === 'overview-health-trend';
  const primary = chartPrimaryColor(data, palette, scheme);
  const series = data.series.map(item => ({
    id: item.id,
    label: item.label,
    color:
      item.style === 'primary'
        ? primary
        : data.metric === 'bloodPressure'
          ? palette.secondary
          : palette.primaryText,
    dash: item.style === 'secondary' ? [5, 3] : [],
  }));
  const dataRows = rows.map((row, index) => {
    const x = typeof row.x === 'number' ? row.x : index;
    const sourceX =
      typeof row.x === 'number'
        ? new Date(row.x).toISOString().slice(0, 10)
        : row.x;
    const measured = (
      line?.segments
        .filter(item => !item.bridge)
        .map(item => ({ key: item.id, seriesId: item.seriesId })) ??
      series.map(item => ({ key: item.id, seriesId: item.id }))
    ).flatMap(item =>
      typeof row[item.key] === 'number'
        ? [{ seriesId: item.seriesId, y: row[item.key] as number }]
        : [],
    );
    return { x, sourceX, measured };
  });
  const x =
    kind === 'line'
      ? [dataRows[0]!.x, dataRows[dataRows.length - 1]!.x]
      : [-0.5, dataRows.length - 0.5];
  const xTicks = dataRows.map((row, index) => ({
    value: row.x,
    label:
      kind === 'line' && lineAxis === 'time'
        ? index === 0 || index === dataRows.length - 1
          ? formatChartTimeTick(row.x)
          : ''
        : formatChartTick(row.sourceX, 'day'),
  }));
  const lines =
    line?.segments.map(segment => ({
      ...series.find(item => item.id === segment.seriesId)!,
      id: segment.id,
      seriesId: segment.seriesId,
      bridge: Boolean(segment.bridge),
      ...(segment.bridge ? { dash: [4, 4], opacity: 0.6 } : { opacity: 1 }),
      points: rows.flatMap((row, index) =>
        typeof row[segment.id] === 'number'
          ? [{ x: dataRows[index]!.x, y: row[segment.id] as number }]
          : [],
      ),
    })) ?? [];
  return {
    kind,
    x,
    xTicks,
    rows: dataRows,
    lines,
    series,
    yFormat: nativeAxisLabelFormat(data.metric, unit, cardless),
    // The prior Overview bar contract asked for four labels; other plots use
    // the native framework's normal automatic axis selection.
    yDesiredCount: kind === 'bar' && cardless ? 4 : undefined,
    fontSize: 11 * fontScale,
    labelColor: palette.text,
    gridColor: palette.border,
    background: cardless ? 'transparent' : palette.chartBackground,
    plotBackground: cardless ? 'transparent' : palette.chartPlotBackground,
    pointFill: cardless ? 'transparent' : palette.chartBackground,
    yAxisSide: 'leading' as const,
  };
}
