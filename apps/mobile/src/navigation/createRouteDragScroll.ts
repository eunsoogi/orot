import type { RouteScrollViewport } from './navigationRouteScrollViewport';

/** The one grip that acquired the parent pan hold may request bounded physical
 * scrolling. Native onScroll remains the only source of updated offsets. */
export function createRouteDragScroll(
  current: () => boolean,
  readViewport: () => RouteScrollViewport | null,
  scrollTo: (offset: number) => void,
) {
  let pendingOffset: number | undefined;
  return (pointerY: number, mayScroll?: () => boolean) => {
    if (!current() || !Number.isFinite(pointerY)) return;
    const view = readViewport();
    if (!view || pointerY < view.y || pointerY > view.y + view.height) return;
    if (pendingOffset !== undefined && view.offset === pendingOffset) return;
    pendingOffset = undefined;
    const inset = Math.min(56, view.height / 4);
    const top = pointerY - view.y;
    const bottom = view.height - top;
    const speed =
      top < inset
        ? -Math.ceil((inset - top) / 4)
        : bottom < inset
          ? Math.ceil((inset - bottom) / 4)
          : 0;
    if (!speed) return;
    view.content.measure((_x, _y, _width, contentHeight) => {
      if (
        !current() ||
        pendingOffset !== undefined ||
        !Number.isFinite(contentHeight)
      )
        return;
      const actual = readViewport();
      if (
        !actual ||
        actual.offset !== view.offset ||
        actual.content !== view.content ||
        actual.x !== view.x ||
        actual.y !== view.y ||
        actual.height !== view.height ||
        actual.width !== view.width ||
        mayScroll?.() === false
      )
        return;
      const maximum = Math.max(0, contentHeight - view.height);
      const target = Math.max(0, Math.min(maximum, view.offset + speed));
      if (target === view.offset) return;
      pendingOffset = view.offset;
      scrollTo(target);
    });
  };
}
