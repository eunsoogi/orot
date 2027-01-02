import type { ViewStyle } from 'react-native';
import { useMeasuredSurfaceInsets } from '../navigation/MeasuredNavigationSurface';
import type { useMeasuredModalClosePlacement } from './MeasuredModalRail';

/**
 * Keeps the content of a modal clear of its side rail from inside the scroll view, so the
 * scroll view and its indicator still reach the edge of the screen. The safe area already
 * keeps the content off its own inset; this adds only what the rail needs beyond it.
 */
export function useModalRailContentInset(
  measurement: ReturnType<typeof useMeasuredModalClosePlacement>['rail'],
): ViewStyle | undefined {
  const insets = useMeasuredSurfaceInsets();
  if (!measurement) return;
  const { side, laneWidth } = measurement.rail;
  return {
    [side === 'left' ? 'paddingLeft' : 'paddingRight']: Math.max(
      laneWidth - insets[side],
      0,
    ),
  };
}
