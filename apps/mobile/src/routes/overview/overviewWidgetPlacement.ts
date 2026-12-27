import { packTwoColumnTiles } from '../../layout/packTwoColumnTiles';

/** Place cards in their previewed order. One column stacks measured heights so a
 * lifted card can leave the flow without moving its neighbors. */
export function placeOverviewWidgets(
  heights: readonly number[],
  indices: readonly number[],
  width: number,
  columnGap: number,
  rowGap: number,
  columns: 1 | 2,
) {
  if (columns === 2)
    return packTwoColumnTiles(
      indices.map(index => heights[index]!),
      width,
      columnGap,
      rowGap,
    );
  let y = 0;
  const positions = indices.map(index => {
    const position = { x: 0, y };
    y += heights[index]! + rowGap;
    return position;
  });
  return { positions, height: Math.max(0, y - rowGap) };
}
