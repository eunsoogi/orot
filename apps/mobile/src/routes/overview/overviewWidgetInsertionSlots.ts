import { packTwoColumnTiles } from '../../layout/packTwoColumnTiles';

type Size = Readonly<{ width: number; height: number }>;
type Point = Readonly<{ x: number; y: number }>;
type Tile = { readonly height: number };

/** Place a real dragged-card-sized gap at each possible insertion into the
 * remaining keyed order; use the stock masonry packer, not sorted Y centers. */
export function overviewWidgetInsertionSlots(
  tiles: readonly Tile[],
  from: number,
  cardWidth: number,
  columnGap: number,
  rowGap: number,
  columns: 1 | 2,
) {
  if (
    !Number.isInteger(from) ||
    !tiles[from] ||
    !Number.isFinite(cardWidth) ||
    cardWidth <= 0 ||
    tiles.some(tile => !Number.isFinite(tile.height) || tile.height <= 0)
  )
    return [];
  const dragged = tiles[from]!;
  const remaining = tiles.filter((_, index) => index !== from);
  return tiles.map((_, slot) => {
    const withGap = [...remaining];
    withGap.splice(slot, 0, dragged);
    const position =
      columns === 2
        ? packTwoColumnTiles(
            withGap.map(tile => tile.height),
            cardWidth,
            columnGap,
            rowGap,
          ).positions[slot]!
        : {
            x: 0,
            y: withGap
              .slice(0, slot)
              .reduce((sum, tile) => sum + tile.height + rowGap, 0),
          };
    return { ...position, width: cardWidth, height: dragged.height, slot };
  });
}

/** Coordinates are logical leading-edge and measured grid-local, not screen X/Y. */
export function pickOverviewWidgetInsertion(
  slots: ReturnType<typeof overviewWidgetInsertionSlots>,
  point: Point,
  grid: Size,
  last: number,
) {
  if (
    !Number.isFinite(point.x) ||
    !Number.isFinite(point.y) ||
    !Number.isFinite(grid.width) ||
    !Number.isFinite(grid.height) ||
    point.x < 0 ||
    point.x > grid.width ||
    point.y < 0 ||
    point.y > grid.height
  )
    return undefined;
  let best: number | undefined;
  let closest = Infinity;
  for (const slot of slots) {
    const dx = (point.x - slot.x - slot.width / 2) / slot.width;
    const dy = (point.y - slot.y - slot.height / 2) / Math.max(44, slot.height);
    const distance = dx * dx + dy * dy;
    if (distance < closest || (distance === closest && slot.slot === last)) {
      best = slot.slot;
      closest = distance;
    }
  }
  return best;
}
