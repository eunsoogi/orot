import { pageActionRailLayout } from '../navigationPageActionLayout';
import { navigationRailAnchorInsets } from '../navigationRailAnchorLayout';
import { navigationRailPresentation } from '../navigationRailPresentation';
import {
  NAVIGATION_CONTEXTUAL_RAIL_CONTROL_HEIGHT,
  NAVIGATION_CONTEXTUAL_RAIL_STACK_SPACING,
  NAVIGATION_ROOT_RAIL_GUTTER,
} from '../navigationRootLayout';

const step =
  NAVIGATION_CONTEXTUAL_RAIL_CONTROL_HEIGHT +
  NAVIGATION_CONTEXTUAL_RAIL_STACK_SPACING;
const anchoredPage = [{ railAnchor: 'top' }, { railAnchor: 'bottom' }] as const;

test.each([
  { available: 627, pitch: step, capacity: 9 },
  { available: 471, pitch: step, capacity: 6 },
  { available: 209, pitch: step, capacity: 2 },
  { available: 192, pitch: step, capacity: 2 },
  { available: 191, pitch: step, capacity: 2 },
  { available: 188, pitch: step, capacity: 2 },
  { available: 187, pitch: 68, capacity: 1 },
])(
  'aligns a lone Back with a top page action only when the complete split fits ($available pt)',
  ({ available, pitch, capacity }) => {
    const top = 24;
    const bottom = 20;
    const height = top + available + bottom;
    const left = pageActionRailLayout({
      height,
      top,
      bottom,
      rootTabs: false,
      navigationCount: 1,
      hasContextualBack: true,
      actionCount: 2,
      actions: anchoredPage,
    });
    expect(left).toMatchObject({ fits: true, capacity });
    expect(left.pageTopInset - left.navigationTopInset).toBe(pitch);
    // Page actions stay on the same lane and retain their measured end inset.
    expect(left.pageBottomInset).toBe(bottom);
    if (pitch === step) {
      const right = navigationRailPresentation(
        {
          placement: 'right',
          reservedRightWidth: 72,
          contentWidth: 400,
          windowHeight: height,
          railTopInset: top,
          railBottomInset: bottom,
          railRightInset: 12,
          systemBottomInset: 0,
        },
        0,
        false,
        1,
        2,
        true,
        anchoredPage,
      );
      expect(right.pageDock).toMatchObject({ split: true, capacity: 2 });
      expect(right.pageDock.railTopInset).toBe(top + pitch);
    }
  },
);

test('leaves standalone and distinct navigation groups separated', () => {
  const bounds = {
    height: 400,
    top: 24,
    bottom: 20,
    rootTabs: false,
    navigationCount: 1,
    actionCount: 2,
    hasContextualBack: true,
  };
  for (const options of [
    { actions: [{}, { railAnchor: 'bottom' }] } as const,
    { actions: anchoredPage, navigationCount: 2 },
    { actions: anchoredPage, hasContextualBack: false },
  ]) {
    const layout = pageActionRailLayout({ ...bounds, ...options });
    expect(layout.fits).toBe(true);
    expect(layout.pageTopInset - layout.navigationTopInset).toBe(step + 8);
  }
});

test('uses the same pitch for an explicit lone top action without moving the page dock', () => {
  const page = pageActionRailLayout({
    height: 300,
    top: 24,
    bottom: 20,
    rootTabs: false,
    navigationCount: 1,
    hasContextualBack: true,
    actionCount: 1,
    actions: [anchoredPage[0]],
  });
  expect(page.pageTopInset - page.navigationTopInset).toBe(step);
  expect(page.pageBottomInset).toBe(20);
});

const loneTop = [anchoredPage[0]] as const;
const topPair = [anchoredPage[0], anchoredPage[0]] as const;
const tallerSplit = [...topPair, anchoredPage[1]] as const;

test.each([
  { available: 115, capacity: 0, actions: loneTop },
  { available: 116, capacity: 1, actions: loneTop },
  { available: 131, capacity: 1, actions: loneTop },
  { available: 132, capacity: 1, actions: loneTop },
  { available: 175, capacity: 1, actions: topPair },
  { available: 176, capacity: 2, actions: topPair },
  { available: 187, capacity: 1, actions: anchoredPage },
  { available: 188, capacity: 2, actions: anchoredPage },
  { available: 191, capacity: 2, actions: anchoredPage },
  { available: 192, capacity: 2, actions: anchoredPage },
  { available: 247, capacity: 2, actions: tallerSplit },
  { available: 248, capacity: 3, actions: tallerSplit },
])(
  'uses the same pitch only for a complete direct run at $available pt',
  ({ available, capacity, actions }) => {
    for (const railSide of ['left', 'right'] as const) {
      for (const keyboard of [false, true]) {
        const top = 24;
        const normalBottom = 20;
        const windowHeight = 700;
        const bottom = keyboard ? NAVIGATION_ROOT_RAIL_GUTTER : normalBottom;
        const height = top + available + bottom;
        const plan = navigationRailPresentation(
          {
            placement: 'right',
            railSide,
            reservedRightWidth: 72,
            contentWidth: 400,
            windowHeight: keyboard ? windowHeight : height,
            railTopInset: top,
            railBottomInset: normalBottom,
            railRightInset: 12,
            systemBottomInset: 0,
          },
          keyboard ? windowHeight - height : 0,
          false,
          1,
          actions.length,
          true,
          actions,
        );
        expect(plan.pageDock.capacity).toBe(capacity);
        expect(plan.keyboardSuspended).toBe(keyboard && capacity === 0);
        if (capacity < actions.length) {
          expect(plan.pageDock.split).toBe(false);
          continue;
        }
        expect(plan.rightLayout?.railSide).toBe(railSide);
        expect(plan.height).toBe(height);
        expect(plan.pageDock.railBottomInset).toBe(bottom);
        const back =
          railSide === 'right' ? top : plan.pageLayout!.navigationTopInset;
        expect(plan.pageDock.railTopInset - back).toBe(step);
        expect(plan.pageDock.split).toBe(railSide === 'right');
      }
    }
  },
);

test('a thin right dock never reanchors on an incomplete count or a second navigation control', () => {
  const layout = {
    placement: 'right',
    railSide: 'right',
    reservedRightWidth: 72,
    contentWidth: 400,
    windowHeight: 235,
    railTopInset: 24,
    railBottomInset: 20,
    railRightInset: 12,
    systemBottomInset: 0,
  } as const;
  const known = {
    layout,
    height: layout.windowHeight,
    bottomInset: layout.railBottomInset,
    hasRootTabs: false,
    hasContextualBack: true,
    actions: anchoredPage,
    legacy: { capacity: 2, pageTopInset: 95, pageBottomInset: 20 },
  };
  const legacy = {
    split: false,
    capacity: 2,
    railTopInset: 95,
    railBottomInset: 20,
  };
  expect(navigationRailAnchorInsets(known)).toEqual(legacy);
  expect(
    navigationRailAnchorInsets({
      ...known,
      contextualBackOnly: true,
      legacy: { ...known.legacy, capacity: 1 },
    }),
  ).toEqual({ ...legacy, capacity: 1 });
  expect(
    navigationRailAnchorInsets({
      ...known,
      contextualBackOnly: true,
    }),
  ).toEqual({ ...legacy, railTopInset: 84, split: true });
});
