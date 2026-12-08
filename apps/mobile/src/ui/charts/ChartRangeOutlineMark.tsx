import { Line, Polygon } from 'react-native-svg';

/** A secondary series drawn hollow (outlined capsule or diamond) so it is
 * told apart from the filled primary series by shape, not colour alone. */
export function ChartRangeOutlineMark({
  mark,
  color,
  contrast,
}: {
  readonly mark: {
    readonly x: number;
    readonly high: number;
    readonly low: number;
    readonly mean: number;
    readonly stroke: number;
  };
  readonly color: string;
  readonly contrast: string;
}) {
  const outline = 1.8;
  if (mark.high === mark.low) {
    const half = Math.max(3.5, mark.stroke / 2 + 1);
    return (
      <Polygon
        testID="chart-range-single-outline"
        points={[
          `${mark.x},${mark.mean - half}`,
          `${mark.x + half},${mark.mean}`,
          `${mark.x},${mark.mean + half}`,
          `${mark.x - half},${mark.mean}`,
        ].join(' ')}
        fill={contrast}
        stroke={color}
        strokeWidth={outline}
      />
    );
  }
  const width = Math.max(mark.stroke, 2 * outline + 2);
  return (
    <>
      <Line
        testID="chart-range-span-outline"
        x1={mark.x}
        x2={mark.x}
        y1={mark.high}
        y2={mark.low}
        stroke={color}
        strokeWidth={width}
        strokeLinecap="round"
      />
      <Line
        x1={mark.x}
        x2={mark.x}
        y1={mark.high}
        y2={mark.low}
        stroke={contrast}
        strokeWidth={width - 2 * outline}
        strokeLinecap="round"
      />
      <Line
        testID="chart-range-mean-tick"
        x1={mark.x - width / 2}
        x2={mark.x + width / 2}
        y1={mark.mean}
        y2={mark.mean}
        stroke={color}
        strokeWidth={outline}
      />
    </>
  );
}
