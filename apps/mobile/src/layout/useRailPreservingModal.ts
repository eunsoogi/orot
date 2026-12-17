import { useLayoutEffect, useRef } from 'react';
import { usePhotoViewerRail } from './usePhotoViewerRail';

const noInsets = { top: 0, bottom: 0 };

/** A full-window Duo overlay must not detach the native rail that proves its
 * window and axis. Keep the original page-sheet behavior on compact phones. */
export const measuredModalStyle = (fullWindow: boolean) =>
  fullWindow ? ('overFullScreen' as const) : ('pageSheet' as const);

/** Photo and reader surfaces are always full-window. Preserve the presenter
 * only when a rail was measured, and keep UIKit's style fixed until dismissal. */
export function useRailPreservingFullscreen(visible: boolean) {
  const rail = usePhotoViewerRail(noInsets);
  const committed = useRef<'fullScreen' | 'overFullScreen' | undefined>(
    undefined,
  );
  const style = committed.current ?? (rail ? 'overFullScreen' : 'fullScreen');

  useLayoutEffect(() => {
    committed.current = visible ? style : undefined;
  }, [visible, style]);

  return style;
}
