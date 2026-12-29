import { NavigationContext } from '@react-navigation/native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { I18nManager, StyleSheet, Text, View } from 'react-native';
import { appColors } from '../../layout/appColors';
import { appRadii } from '../../layout/appRadii';
import { appSpacing } from '../../layout/appSpacing';
import { OverviewMetricTiles } from './OverviewMetricTiles';
import { OverviewWidgetReorderHeader } from './OverviewWidgetReorderGrip';
import { installOverviewWidgetViewport } from './testSupport/installOverviewWidgetViewport';
import {
  choices,
  dragSurface,
  grid,
  layout,
  pointer,
  tile,
} from './testSupport/overviewWidgetGestureFixture';
import { ChartPressSample } from './testSupport/overviewWidgetLiftAssertions';

type Frame = { x: number; y: number; width: number; height: number };
const surfaceId = 'overview-widget-lifted-surface-sleep';
const marker = () => screen.queryByTestId('overview-widget-insertion-slot');
const tileStyle = () => StyleSheet.flatten(tile().props.style);
const liftedSurface = () =>
  screen.queryByTestId(surfaceId, { includeHiddenElements: true });
const content = () => screen.getByTestId('overview-lift-content-sleep');

const grow = ({ x, y, width, height }: Frame): Frame => ({
  x: x - 12,
  y: y - 12,
  width: width + 24,
  height: height + 24,
});

/** The host only knows the supplied native layout and the actual rendered
 * style contract. A viewport screenshot/real UIView frame is a separate gate. */
function measuredTile(gridWidth: number, height: number): Frame {
  const style = tileStyle();
  const x = I18nManager.isRTL
    ? gridWidth - (style.start ?? 0) - style.width
    : (style.start ?? 0);
  const transform = (style.transform ?? []) as Record<string, number>[];
  return {
    x: x + (transform.find(t => 'translateX' in t)?.translateX ?? 0),
    y:
      (style.top ?? 0) +
      (transform.find(t => 'translateY' in t)?.translateY ?? 0),
    width: style.width,
    height,
  };
}

function paintedFrame(frame: Frame): Frame {
  const node = liftedSurface();
  if (!node) {
    // The old painted surface is the lifted tile itself, with no extra space.
    expect(tileStyle()).toMatchObject({
      backgroundColor: appColors.surface,
      borderRadius: appRadii.xl,
    });
    return frame;
  }
  expect(screen.queryByTestId(surfaceId)).toBeNull();
  expect(tileStyle().backgroundColor).toBeUndefined();
  expect(tileStyle().borderRadius).toBeUndefined();
  const style = StyleSheet.flatten(node.props.style);
  expect(style).toMatchObject({
    position: 'absolute',
    backgroundColor: appColors.surface,
    borderRadius: appRadii.xl,
  });
  const left = I18nManager.isRTL ? style.end : style.start;
  const right = I18nManager.isRTL ? style.start : style.end;
  return {
    x: frame.x + left,
    y: frame.y + style.top,
    width: frame.width - left - right,
    height: frame.height - style.top - style.bottom,
  };
}

test.each([
  { width: 320, cardWidth: 320, fontScale: 1, rtl: false, height: 100 },
  { width: 654, cardWidth: 320, fontScale: 1, rtl: false, height: 100 },
  { width: 320, cardWidth: 320, fontScale: 3, rtl: true, height: 180 },
  { width: 1934, cardWidth: 960, fontScale: 3, rtl: true, height: 180 },
])(
  'lift expands only its painted frame without reflow: $width/$fontScale RTL=$rtl',
  async ({ width, cardWidth, fontScale, rtl, height }) => {
    const originalRtl = I18nManager.isRTL;
    const viewport = installOverviewWidgetViewport(width);
    jest
      .mocked(require('react-native').useWindowDimensions)
      .mockReturnValue({ width, height: 800, scale: 3, fontScale });
    const tap = jest.fn();
    try {
      I18nManager.isRTL = rtl;
      await render(
        <NavigationContext.Provider
          value={
            { isFocused: () => true, addListener: () => () => {} } as never
          }
        >
          <OverviewMetricTiles
            choices={choices}
            renderTile={(choice, renderedWidth) => (
              <View
                testID={`overview-lift-content-${choice}`}
                style={{ width: renderedWidth, height }}
              >
                <OverviewWidgetReorderHeader>
                  <Text>{choice}</Text>
                </OverviewWidgetReorderHeader>
                <ChartPressSample choice={choice} onPress={tap} />
              </View>
            )}
          />
        </NavigationContext.Provider>,
      );
      await layout(grid(), width, 360);
      for (const choice of choices)
        await layout(tile(choice), cardWidth, height);
      const before = measuredTile(width, height);
      const owner = content();
      const contentStyle = StyleSheet.flatten(owner.props.style);
      expect(contentStyle).toEqual({ width: cardWidth, height });
      expect(liftedSurface()).toBeNull();
      expect(tileStyle().backgroundColor).toBeUndefined();
      expect(marker()).toBeNull();
      await fireEvent.press(screen.getByTestId('chart-sleep'));
      expect(tap).toHaveBeenCalledTimes(1);
      const x = before.x + cardWidth / 2,
        y = before.y + height / 2;
      await act(async () => dragSurface().begin(pointer(x, y)));
      expect(marker()).toBeVisible();
      const picked = measuredTile(width, height);
      expect(picked).toEqual(before);
      expect(viewport.paint).toHaveBeenLastCalledWith(
        expect.objectContaining({
          id: surfaceId,
          tile: picked,
          clip: { x: 0, y: 0, width, height: 300 },
          outset: 12,
        }),
      );
      expect(content()).toBe(owner);
      expect(StyleSheet.flatten(content().props.style)).toEqual(contentStyle);
      expect(tileStyle().padding).toBeUndefined();
      expect(tileStyle().zIndex).toBeGreaterThan(0);
      const slot = StyleSheet.flatten(marker()!.props.style);
      expect(slot).toMatchObject({
        start: 0,
        top: 0,
        width: cardWidth,
        height,
      });
      const painted = paintedFrame(picked);
      const surfaceAtPickup = liftedSurface()?.props;
      // Simulate native's unchanged tile-layout receipt: it must not invalidate geometry.
      await layout(tile(), cardWidth, height);
      expect(marker()).toBeVisible();
      await fireEvent.press(screen.getByTestId('chart-sleep'));
      expect(tap).toHaveBeenCalledTimes(1);
      await act(async () => dragSurface().change(pointer(x + 2, y + 2)));
      expect(marker()).toBeVisible();
      const moved = measuredTile(width, height);
      expect(moved).toEqual({ ...before, x: before.x + 2, y: before.y + 2 });
      expect(viewport.paint).toHaveBeenLastCalledWith(
        expect.objectContaining({ tile: moved }),
      );
      expect(StyleSheet.flatten(marker()!.props.style)).toEqual(slot);
      expect(content()).toBe(owner);
      const paintedMoved = paintedFrame(moved);
      const surfaceAtMove = liftedSurface()?.props;
      await act(async () => dragSurface().cancel());
      expect(marker()).toBeNull();
      expect(liftedSurface()).toBeNull();
      expect(measuredTile(width, height)).toEqual(before);
      expect(content()).toBe(owner);
      // An unchanged stationary pickup/end retires the surface and keeps content.
      await act(async () => dragSurface().begin(pointer(x, y)));
      expect(marker()).toBeVisible();
      await act(async () => dragSurface().end(pointer(x, y)));
      expect(marker()).toBeNull();
      expect(liftedSurface()).toBeNull();
      expect(content()).toBe(owner);
      expect(measuredTile(width, height)).toEqual(before);
      // This exact geometric difference is RED on the old painted tile.
      expect({ pickup: painted, move: paintedMoved }).toEqual({
        pickup: grow(picked),
        move: grow(moved),
      });
      expect(surfaceAtPickup).toMatchObject({
        pointerEvents: 'none',
        accessible: false,
        accessibilityElementsHidden: true,
      });
      expect(surfaceAtMove).toMatchObject({
        pointerEvents: 'none',
        accessible: false,
        accessibilityElementsHidden: true,
      });
      expect(appSpacing.md).toBe(12);
    } finally {
      viewport.restore();
      I18nManager.isRTL = originalRtl;
    }
  },
);
