/** Place the next tile in the earliest open column, left first on a tie.
 * Tops never decrease in input order, so reading by position keeps that order.
 * The enclosing height includes the deepest tile, not the empty gutter. */
export function packTwoColumnTiles(
  heights: readonly number[],
  cardWidth: number,
  columnGap: number,
  rowGap: number,
) {
  const nextTop = [0, 0];
  const positions = heights.map(height => {
    const column = nextTop[0]! <= nextTop[1]! ? 0 : 1;
    const y = nextTop[column]!;
    nextTop[column] = y + height + rowGap;
    return { x: column * (cardWidth + columnGap), y };
  });
  return {
    positions,
    height: Math.max(0, ...nextTop) - (heights.length ? rowGap : 0),
  };
}
