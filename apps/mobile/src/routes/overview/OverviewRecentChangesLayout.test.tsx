import '../../../test-support/mocks/safeArea';
import { act, fireEvent, screen, within } from '@testing-library/react-native';
import { Dimensions, StyleSheet } from 'react-native';
import { appColorPalettes, appColors } from '../../layout/appColors';
import { appSpacing } from '../../layout/appSpacing';
import { openGeometry } from '../../navigation/testSupport/navigationOpenGeometry';
import { leftSplitGeometry } from '../../navigation/testSupport/navigationSplitGeometry';
import {
  BOTTOM_NAVIGATION_CONTENT_INSET,
  NAVIGATION_CONTENT_GAP,
} from '../../navigation/navigationLayout';
import type { NavigationGeometryPayload } from '../../navigation/navigationGeometry';
import { createComparedMetric } from './testSupport/overviewMetricLayoutFixtures';
import { overviewMetricStyles } from './overviewMetricStyles';
import {
  mountRecentChanges,
  registerRecentChangesScene,
  weeklySleep,
} from './testSupport/recentChangesFixture';

registerRecentChangesScene();

const compact: NavigationGeometryPayload = {
  windowBounds: { x: 0, y: 0, width: 320, height: 640 },
  safeAreaInsets: { top: 0, right: 0, bottom: 34, left: 0 },
  reservedRegionsSupported: false,
  reservedRegions: [],
  navigationSide: 'bottom',
};
const layouts = [
  { geometry: compact, left: 0, right: 0, gutter: appSpacing.xl },
  {
    geometry: { ...openGeometry, navigationSide: 'right' },
    left: 0,
    right: 84,
    gutter: appSpacing.xxl,
  },
  {
    geometry: { ...leftSplitGeometry, navigationSide: 'left' },
    left: 72,
    right: 0,
    gutter: appSpacing.xxl,
  },
] as const;

test('all three cards reflow at maximum type inside compact, expanded and split navigation', async () => {
  const original = Dimensions.get('window');
  const host = await mountRecentChanges(
    {
      sleep: weeklySleep,
      steps: createComparedMetric('steps', 7, 7),
      workouts: createComparedMetric('workouts', 7, 7),
    },
    ['sleep', 'steps', 'workouts'],
  );
  try {
    await host.open();
    const detail = screen.getByTestId('overview-recent-changes-detail');
    const scroll = screen.getByTestId('navigation-route-scroll');
    const sensor = screen.getByTestId('navigation-window-geometry-sensor');
    const key = host.controller.getSnapshot().currentRoute.key;
    const cards = within(detail).getAllByTestId(
      /^overview-recent-change-card-/,
    );
    expect(cards).toHaveLength(3);
    for (const { geometry, left, right, gutter } of layouts) {
      const { width, height } = geometry.windowBounds;
      await act(async () =>
        Dimensions.set({
          window: { ...original, width, height, fontScale: 3.12 },
        }),
      );
      await fireEvent(sensor, 'geometryChange', { nativeEvent: geometry });
      await fireEvent(
        screen.getByTestId('navigation-visible-viewport'),
        'layout',
        {
          nativeEvent: { layout: geometry.windowBounds },
        },
      );
      const region = screen.getByTestId('navigation-content-region');
      expect(region).toHaveStyle({ left, right });
      expect(region).toContainElement(detail);
      expect(
        screen.getByTestId('navigation-route-columns-' + key + '-primary'),
      ).toHaveStyle({
        width: width - left - right,
      });
      expect(screen.getByTestId('navigation-route-scroll')).toBe(scroll);
      expect(scroll).toHaveProp('scrollEnabled', true);
      expect(scroll).toContainElement(cards[2]!);
      const back = screen.getByTestId('navigation-back');
      expect(back).toBeEnabled();
      expect(region).not.toContainElement(back);
      const insets = StyleSheet.flatten(scroll.props.contentContainerStyle);
      if (geometry.navigationSide === 'bottom') {
        expect(insets.paddingBottom).toBeGreaterThanOrEqual(
          BOTTOM_NAVIGATION_CONTENT_INSET + NAVIGATION_CONTENT_GAP,
        );
      } else {
        const rail = screen.getByTestId('navigation-right-rail');
        expect(rail).toHaveProp('layoutMode', geometry.navigationSide);
        expect(rail).toContainElement(back);
        expect(insets.paddingBottom).toBeGreaterThanOrEqual(
          geometry.safeAreaInsets.bottom + NAVIGATION_CONTENT_GAP,
        );
      }
      expect(detail).toHaveStyle({
        ...overviewMetricStyles.sections,
        backgroundColor: appColors.background,
        paddingHorizontal: gutter,
      });
      for (const card of cards) {
        expect(card).toBeVisible();
        expect(card).toHaveStyle(overviewMetricStyles.metricWidgetShell);
        const style = StyleSheet.flatten(card.props.style);
        expect(style.height).toBeUndefined();
        expect(style.maxHeight).toBeUndefined();
        expect(style.overflow).not.toBe('hidden');
        const body = within(card);
        const heading = body.getByTestId(
          /^overview-recent-change-heading-[^-]+$/,
        );
        expect(heading).toHaveStyle({ flexWrap: 'wrap' });
        expect(within(heading).queryByTestId(/-icon$/)).toBeNull();
        expect(heading.children).toHaveLength(1);
        const sentence = body.getByTestId(/^overview-recent-change-sentence-/);
        expect(sentence.props.numberOfLines).toBeUndefined();
        expect(sentence.props.allowFontScaling).not.toBe(false);
        expect(sentence.props.maxFontSizeMultiplier).toBeUndefined();
        expect(sentence).toHaveStyle({ flexShrink: 1 });
      }
      await fireEvent.scroll(scroll, {
        nativeEvent: { contentOffset: { x: 0, y: 520 } },
      });
      expect(
        within(scroll).getByTestId('overview-recent-change-card-workouts'),
      ).toBe(cards[2]);
    }
    for (const scheme of ['light', 'dark'] as const) {
      const palette = appColorPalettes[scheme];
      expect(
        StyleSheet.flatten(detail.props.style).backgroundColor,
      ).toMatchObject({
        dynamic: { [scheme]: palette.background },
      });
      const card = cards[0]!;
      expect(
        StyleSheet.flatten(card.props.style).backgroundColor,
      ).toMatchObject({
        dynamic: { [scheme]: palette.overviewWidgetSurface },
      });
      const amount = within(card).getByTestId(
        'overview-recent-change-evidence',
      );
      expect(StyleSheet.flatten(amount.props.style).color).toMatchObject({
        dynamic: { [scheme]: palette.primaryText },
      });
    }
  } finally {
    await host.view.unmount();
    Dimensions.set({ window: original });
  }
});
