import { useState } from 'react';
import { usePhotoViewerRail } from '../layout/usePhotoViewerRail';
import { NAVIGATION_MINIMUM_COLUMN_WIDTH } from '../navigation/navigationRootLayout';

type Frame = { readonly width: number; readonly height: number };
type Inset = { readonly top: number; readonly bottom: number };
type Presentation = 'fullScreen' | 'pageSheet';
const noInsets = { top: 0, bottom: 0 };

export type DietFoodSearchRail = NonNullable<
  ReturnType<typeof usePhotoViewerRail>
>;

/** Keep UIKit's presentation fixed for the lifetime of this editor sheet. */
export function useDietFoodSearchPresentation(open: boolean) {
  const presenterRail = usePhotoViewerRail(noInsets);
  const [style, setStyle] = useState<Presentation>('pageSheet');
  return {
    style,
    prepare() {
      if (!open) setStyle(presenterRail ? 'fullScreen' : 'pageSheet');
    },
  };
}

/** Require both the modal's own physical geometry and its measured content lane. */
export function useDietFoodSearchRail(frame: Frame | undefined, insets: Inset) {
  const rail = usePhotoViewerRail(insets, true);
  if (
    !rail ||
    !frame ||
    Math.abs(frame.height - rail.height) > 1 ||
    frame.width - rail.laneWidth < NAVIGATION_MINIMUM_COLUMN_WIDTH
  )
    return;
  return rail;
}
