import type { NavigationContentFrame } from './navigationContentFrame';
import type { NavigationGeometryRect } from './navigationGeometry';

/** A complete target can cross adjacent usable strips. Test the original
 * active blockers, not the dimensions of one arbitrarily partitioned strip. */
export function measuredSafeActionSlot(
  {
    availableContentFrame: area,
    viewportFrame: viewport,
  }: Pick<NavigationContentFrame, 'availableContentFrame' | 'viewportFrame'>,
  side: 'left' | 'right',
  blocked: readonly NavigationGeometryRect[],
  target: number,
  width = target,
) {
  if (area.width < width || area.height < target) return;
  const reflect = (rect: NavigationGeometryRect) =>
    side === 'left' ? rect.x : -rect.x - rect.width;
  const blockers = blocked
    .filter(
      rect =>
        rect.width > 0 &&
        rect.height > 0 &&
        rect.x < area.x + area.width &&
        rect.x + rect.width > area.x &&
        rect.y < area.y + area.height &&
        rect.y + rect.height > area.y,
    )
    .map(rect => ({ ...rect, x: reflect(rect) }))
    .sort((a, b) => a.x - b.x);
  const minX = reflect(area);
  const maxX = minX + area.width - width;
  const lowest = area.y + area.height - target;
  // Within each open interval between events, the same horizontal blockers
  // apply. The interval's endpoints cannot add an intersection by touching.
  const rows = new Set([area.y, lowest]);
  for (const { y, height } of blockers) {
    for (const event of [y - target, y + height]) {
      if (event >= area.y && event <= lowest) rows.add(event);
    }
  }
  for (const y of [...rows].sort((a, b) => b - a)) {
    let x = minX;
    for (const rect of blockers) {
      if (x + width <= rect.x) break;
      if (
        y < rect.y + rect.height &&
        y + target > rect.y &&
        x < rect.x + rect.width
      )
        x = rect.x + rect.width;
      if (x > maxX) break;
    }
    if (x <= maxX) {
      return {
        left: (side === 'left' ? x : -x - width) - viewport.x,
        bottom: viewport.y + viewport.height - y - target,
      };
    }
  }
}
