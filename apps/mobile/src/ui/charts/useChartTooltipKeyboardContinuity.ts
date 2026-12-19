import { useLayoutEffect, useRef } from 'react';
import type { NavigationGeometryRect as Rect } from '../../navigation/navigationGeometry';
import { chartRectValid, intersectChartRects } from './chartTooltipPlacement';

function sameFrame(left: Rect | undefined, right: Rect | undefined) {
  return (
    left === right ||
    Boolean(
      left &&
      right &&
      left.x === right.x &&
      left.y === right.y &&
      left.width === right.width &&
      left.height === right.height,
    )
  );
}

/** Keep a currently painted callout only for an equivalent lateral change on
 * the same proven side rail. New obstruction, unknown geometry, and ordinary
 * or vertically changing keyboard transitions keep the previous dismissal. */
export function useChartTooltipKeyboardContinuity(
  keyboard: Rect | undefined,
  provenSide: boolean,
  plot: Rect | undefined,
  tooltip: Rect | undefined,
  dismiss: () => void,
) {
  const previous = useRef<{ keyboard?: Rect; provenSide: boolean }>({
    keyboard,
    provenSide,
  });
  useLayoutEffect(() => {
    const { keyboard: before, provenSide: wasProven } = previous.current;
    previous.current = { keyboard, provenSide };
    if (sameFrame(before, keyboard)) return;
    const clear =
      wasProven &&
      provenSide &&
      before &&
      keyboard &&
      chartRectValid(before) &&
      chartRectValid(keyboard) &&
      before.y === keyboard.y &&
      before.height === keyboard.height &&
      plot &&
      tooltip &&
      !intersectChartRects(before, plot) &&
      !intersectChartRects(before, tooltip) &&
      !intersectChartRects(keyboard, plot) &&
      !intersectChartRects(keyboard, tooltip);
    if (!clear) dismiss();
  }, [keyboard, provenSide, plot, tooltip, dismiss]);
}
