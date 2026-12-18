import {
  measuredModalStyle,
  usePreserveMeasuredModalPresenter,
} from '../layout/useRailPreservingModal';
import { useState } from 'react';
import { useRetainedMeasuredModalRail } from '../layout/useRetainedMeasuredModalRail';
import { useNavigationGeometry } from '../navigation/NavigationGeometryProvider';

type Frame = { readonly width: number; readonly height: number };
type Inset = { readonly top: number; readonly bottom: number };
type Presentation = ReturnType<typeof measuredModalStyle>;

export type DietFoodSearchRail = NonNullable<
  ReturnType<typeof useRetainedMeasuredModalRail>
>;

/** Keep UIKit's presentation fixed for the lifetime of this editor sheet. */
export function useDietFoodSearchPresentation(open: boolean) {
  const preservePresenter = usePreserveMeasuredModalPresenter();
  // A nested meal lane may exclude the sidebar. Only its measured native
  // window selects a full-screen presentation; the sheet measures itself.
  const preserveInWindow = usePreserveMeasuredModalPresenter(true);
  const [style, setStyle] = useState<Presentation>('pageSheet');
  return {
    style,
    prepare(savedPortion = false) {
      if (!open)
        setStyle(
          measuredModalStyle(
            preservePresenter || (savedPortion && preserveInWindow),
          ),
        );
    },
  };
}

/** Match the measured horizontal axis; the keyboard can shorten the React
 * body before UIKit publishes its next viewport. Use only the shared visible
 * height so a rail is kept only while all of its controls still fit. */
export function useDietFoodSearchRail(
  frame: Frame | undefined,
  insets: Inset,
  showRail = true,
  scope?: string,
) {
  const rail = useRetainedMeasuredModalRail(
    insets,
    true,
    // Keyboard layout changes height, not the route or its horizontal axis.
    JSON.stringify([frame?.width, showRail, scope]),
  );
  const geometry = useNavigationGeometry();
  const viewportWidth =
    geometry?.viewportBounds?.width ?? geometry?.windowBounds.width;
  if (
    !showRail ||
    !rail ||
    !frame ||
    viewportWidth === undefined ||
    Math.abs(frame.width - viewportWidth) > 1
  )
    return;
  // A positively measured keyboard in the opposite pane can shorten only
  // the React body. Let the native portal use that still-visible full height.
  return {
    ...rail,
    height: rail.keyboardClear
      ? rail.height
      : Math.min(frame.height, rail.height),
  };
}
