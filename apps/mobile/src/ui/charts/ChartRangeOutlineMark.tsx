/** A secondary series drawn hollow (outlined capsule or diamond) so it is
 * told apart from the filled primary series by shape, not colour alone. */
export function chartRangeOutlineMark({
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
  return {
    kind: 'outline' as const,
    x: mark.x,
    high: mark.high,
    low: mark.low,
    mean: mark.mean,
    color,
    contrast,
    outline,
    half: Math.max(3.5, mark.stroke / 2 + 1),
    width: Math.max(mark.stroke, 2 * outline + 2),
  };
}
