import { useContext, useMemo } from 'react';
import { useOptionalMeasuredInsets } from '../../navigation/MeasuredNavigationSurface';
import { useNavigationWindowObservation } from '../../navigation/NavigationGeometryProvider';
import { useNavigationContentFrame } from '../../navigation/navigationContentFrame';
import { NavigationRootLayoutContext } from '../../navigation/navigationRootLayout';
import { useNavigationOcclusion } from '../../navigation/useNavigationContentInset';
import { retainedPaintedRailReading } from '../../navigation/useNavigationViewportRailLayout';
import { resolveChartTooltipViewport } from './chartTooltipPlacement';
import { observedNavigationSide } from '../../navigation/navigationDuoGeometry';

/** Read current clipping, borrowing only the non-clipping fields of an exact held side rail. */
export function useChartTooltipViewport(width: number, height: number) {
  const safe = useOptionalMeasuredInsets();
  const frame = useNavigationContentFrame();
  const layout = useContext(NavigationRootLayoutContext);
  const { geometry, readingWindowID, attachedWindowID, presentationDetached } =
    useNavigationWindowObservation();
  const bottom = useNavigationOcclusion().scrollContentInsets.bottom;
  const held =
    frame && frame.side !== 'bottom'
      ? retainedPaintedRailReading(layout, geometry)
      : undefined;
  const viewport = useMemo(
    () =>
      resolveChartTooltipViewport(
        frame && held
          ? { ...frame, navigationFrame: held.navigationFrame ?? null }
          : frame,
        geometry && held
          ? {
              ...geometry,
              hasHinge: held.hasHinge,
              hingeObservationPending: held.hingeObservationPending,
              navigationSide: held.navigationSide,
              navigationWidth: held.navigationWidth,
              navigationFrame: held.navigationFrame,
            }
          : geometry,
        safe,
        width,
        height,
        bottom,
      ),
    [frame, geometry, held, safe, width, height, bottom],
  );
  // An equal rectangle cannot carry a selection through an actual window or rail replacement.
  const ownerKey = JSON.stringify([
    attachedWindowID,
    presentationDetached,
    (held ?? geometry)?.attachedRailReceipt,
  ]);
  const measured = held ?? geometry;
  const side = frame?.side;
  return {
    viewport,
    geometry,
    ownerKey,
    keyboardLateralContinuity: Boolean(
      attachedWindowID &&
      attachedWindowID === readingWindowID &&
      !presentationDetached &&
      side &&
      side !== 'bottom' &&
      measured?.attachedRailReceipt &&
      observedNavigationSide(measured) === side,
    ),
  };
}
