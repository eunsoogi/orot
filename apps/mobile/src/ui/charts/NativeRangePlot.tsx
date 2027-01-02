import {
  requireNativeComponent,
  processColor,
  type ViewProps,
} from 'react-native';
import type {
  chartDailyRangeMark,
  chartDailyRangeTrend,
} from './ChartDailyRangeTrend';
import type { chartRangeOutlineMark } from './ChartRangeOutlineMark';

export type FilledRangeMark = {
  readonly kind: 'flat' | 'single' | 'span';
  readonly x: number;
  readonly high: number;
  readonly low: number;
  readonly mean: number;
  readonly stroke: number;
  readonly flatHalfWidth: 3;
  readonly color: string;
  readonly contrast: string;
};
export interface RangeDrawing {
  readonly guideColor: string;
  readonly dashedGuides: boolean;
  readonly guideEnd: number;
  readonly guides: readonly number[];
  readonly trends: ReturnType<typeof chartDailyRangeTrend>;
  readonly marks: readonly (
    | FilledRangeMark
    | ReturnType<typeof chartDailyRangeMark>
    | ReturnType<typeof chartRangeOutlineMark>
  )[];
  readonly labels: readonly {
    readonly text: string;
    readonly x: number;
    readonly baseline: number;
    readonly anchor: 'start' | 'middle' | 'end';
  }[];
  readonly labelColor: string;
  readonly fontSize: number;
}
const RangeView = requireNativeComponent<
  ViewProps & { readonly drawing: object }
>('AppRangePlot');

/** Nested colors use the standard React Native UIColor conversion, not a second palette. */
export function NativeRangeDrawing({
  drawing,
  ...props
}: ViewProps & { readonly drawing: RangeDrawing }) {
  return (
    <RangeView
      {...props}
      drawing={{
        ...drawing,
        guideColor: processColor(drawing.guideColor),
        labelColor: processColor(drawing.labelColor),
        trends: drawing.trends.map(trend => ({
          ...trend,
          color: processColor(trend.color),
        })),
        marks: drawing.marks.map(mark => ({
          ...mark,
          color: processColor(mark.color),
          contrast: processColor(mark.contrast),
        })),
      }}
    />
  );
}
