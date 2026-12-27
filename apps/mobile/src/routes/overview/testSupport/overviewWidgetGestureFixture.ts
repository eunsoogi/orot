import { fireEvent, screen } from '@testing-library/react-native';
import { I18nManager, StyleSheet } from 'react-native';
import { measureOverviewWidgetGrid } from '../overviewWidgetGridMeasurement';

export const choices = ['sleep', 'steps', 'bodyMass'] as const;

export const grid = () => screen.getByTestId('overview-metric-grid');

const observedTileHeights = new Map<string, number>();
export const layout = (
  target: ReturnType<typeof grid>,
  width: number,
  height: number,
) => {
  const id: string = target.props.testID;
  if (id === 'overview-metric-grid') observedTileHeights.clear();
  else observedTileHeights.set(id, height);
  return fireEvent(target, 'layout', {
    nativeEvent: { layout: { width, height, x: 0, y: 0 } },
  });
};
export const pointer = (pageX: number, pageY: number, count = 1) => ({
  nativeEvent: {
    pageX,
    pageY,
    identifier: 1,
    touches: Array.from({ length: count }, () => ({})),
  },
});

let nativeSequence = 0;
let nativeAnchor = { x: 0, y: 0 };
type TestPointer = ReturnType<typeof pointer>;
type Phase = 'begin' | 'change' | 'end' | 'cancel';

export const tile = (choice = 'sleep') =>
  screen.getByTestId(`overview-metric-tile-${choice}`);

export function dragSurface(choice = 'sleep') {
  const host = screen.getByTestId(`overview-widget-card-gesture-${choice}`);
  const dispatch = (phase: Phase, event = pointer(0, 0)) => {
    const { pageX: x, pageY: y, touches } = event.nativeEvent;
    if (phase === 'begin') {
      nativeSequence++;
      measureOverviewWidgetGrid(grid() as never, (_x, _y, width, _, gx, gy) => {
        const style = StyleSheet.flatten(tile(choice).props.style);
        const naturalTop = choices
          .slice(0, choices.indexOf(choice as (typeof choices)[number]))
          .reduce(
            (top, sibling) =>
              top +
              (observedTileHeights.get(`overview-metric-tile-${sibling}`) ??
                0) +
              16,
            0,
          );
        const leading = style.start ?? 0;
        const left = I18nManager.isRTL
          ? width - leading - style.width
          : leading;
        nativeAnchor = {
          x: x - gx - left,
          y: y - gy - (style.top ?? naturalTop),
        };
      });
    }
    host.props.onWidgetLongPress({
      nativeEvent: {
        phase: touches.length > 1 ? 'cancel' : phase,
        sequence: nativeSequence,
        x,
        y,
        localX: nativeAnchor.x,
        localY: nativeAnchor.y,
      },
    });
  };
  return {
    begin: (event: TestPointer) => dispatch('begin', event),
    change: (event: TestPointer) => dispatch('change', event),
    end: (event: TestPointer) => dispatch('end', event),
    cancel: () => dispatch('cancel'),
  };
}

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
