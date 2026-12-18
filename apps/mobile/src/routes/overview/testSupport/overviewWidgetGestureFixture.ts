import { fireEvent, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import type { measureOverviewWidgetGrid } from '../overviewWidgetGridMeasurement';

export const choices = ['sleep', 'steps', 'bodyMass'] as const;

export const grid = () => screen.getByTestId('overview-metric-grid');
export const grip = () => screen.getByTestId('overview-widget-drag-sleep');
export const layout = (
  target: ReturnType<typeof grid>,
  width: number,
  height: number,
) =>
  fireEvent(target, 'layout', {
    nativeEvent: { layout: { width, height, x: 0, y: 0 } },
  });
export const pointer = (pageX: number, pageY: number, count = 1) => ({
  nativeEvent: {
    pageX,
    pageY,
    identifier: 1,
    touches: Array.from({ length: count }, () => ({})),
  },
});

export function measureRenderedMarker(
  host: Parameters<typeof measureOverviewWidgetGrid>[0],
  measure: Parameters<typeof measureOverviewWidgetGrid>[1],
  x: number,
  y: number,
  rtlWidth?: number,
) {
  const node: unknown = host;
  const id = (node as { props?: { testID?: string } } | null)?.props?.testID;
  if (id !== 'overview-widget-insertion-slot') return false;
  const { start, top, height, width } = StyleSheet.flatten(
    screen.getByTestId(id).props.style,
  );
  const leading = rtlWidth === undefined ? start : rtlWidth - start - width;
  measure(start, top, width, height, x + leading, y + top);
  return true;
}
