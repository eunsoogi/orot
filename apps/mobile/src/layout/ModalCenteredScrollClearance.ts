import { useContext, useMemo } from 'react';
import { useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigationWindowObservation } from '../navigation/NavigationGeometryProvider';
import { NavigationWindowActionAttachment } from '../navigation/NavigationWindowActionAttachment';
import { appSpacing } from './appSpacing';
import { floatingModalActionTarget } from './FloatingModalActionHeader';
import { pageHeadingHorizontalInset } from './pageHeadingPresentation';

export type ModalCenteredScrollMeasurement = {
  readonly viewport: string;
  readonly width: number;
  readonly maximumWidth: number;
};

/** Both donor and button holder must see the currently attached modal viewport. */
export function useModalScrollViewport() {
  const { geometry, attachedWindowID, readingWindowID, presentationDetached } =
    useNavigationWindowObservation();
  const { epoch, isCurrent } = useContext(NavigationWindowActionAttachment);
  const { left, right } = useSafeAreaInsets();
  const { fontScale } = useWindowDimensions();
  const frame = geometry?.viewportBounds;
  const width = frame ? frame.width - left - right : 0;
  const key =
    frame &&
    attachedWindowID &&
    attachedWindowID === readingWindowID &&
    !presentationDetached &&
    !geometry?.hingeObservationPending &&
    isCurrent(epoch)
      ? JSON.stringify([
          attachedWindowID,
          epoch,
          frame.x,
          frame.y,
          frame.width,
          frame.height,
          left,
          right,
          fontScale,
        ])
      : undefined;
  return useMemo(
    () =>
      key
        ? { key, width, fontScale, isCurrent: () => isCurrent(epoch) }
        : undefined,
    [key, width, fontScale, isCurrent, epoch],
  );
}

/** Scroll keeps the body in this horizontal lane at every vertical position. */
export function useModalCenteredScrollClearance(
  sample: ModalCenteredScrollMeasurement | undefined,
  actions: number,
) {
  const viewport = useModalScrollViewport();
  if (
    !viewport ||
    !sample ||
    sample.viewport !== viewport.key ||
    !viewport.isCurrent() ||
    viewport.fontScale !== 1 ||
    !Number.isFinite(sample.width) ||
    !Number.isFinite(sample.maximumWidth) ||
    sample.width <= 0 ||
    sample.maximumWidth <= 0 ||
    sample.width > viewport.width
  )
    return false;
  const occupied = Math.max(
    sample.width,
    Math.min(sample.maximumWidth, viewport.width),
  );
  const actionWidth =
    actions * floatingModalActionTarget + (actions - 1) * appSpacing.sm;
  return (
    (viewport.width - occupied) / 2 >=
    pageHeadingHorizontalInset + actionWidth + appSpacing.xs
  );
}
