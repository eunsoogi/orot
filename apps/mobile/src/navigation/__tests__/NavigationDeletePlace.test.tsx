import { act, render, screen } from '@testing-library/react-native';
import { Dimensions } from 'react-native';
import { NavigationActionBar } from '../NavigationActionBar';
import { createNavigationController } from '../navigationController';
import {
  NavigationRootLayoutContext,
  type NavigationRootLayout,
} from '../navigationRootLayout';
import {
  expectSteadyDelete,
  measureBottomRow,
  pageActionLayout,
  pageActionPositions,
  type PageActionPositions,
} from '../testSupport/pageActionPositions';
import type { NavigationRouteAction } from '../useNavigationPrimaryAction';

const metrics = globalThis as typeof globalThis & {
  __OROT_TEST_PAGE_METRICS__?: null;
};
const original = {
  window: Dimensions.get('window'),
  screen: Dimensions.get('screen'),
};
beforeEach(() => {
  metrics.__OROT_TEST_PAGE_METRICS__ = null;
});
afterEach(async () => {
  await act(async () => Dimensions.set(original));
  delete metrics.__OROT_TEST_PAGE_METRICS__;
});

const moreId = 'navigation-page-action-overflow';
const action = (
  id: string,
  extra: Partial<NavigationRouteAction> = {},
): NavigationRouteAction => ({
  id,
  label: id,
  accessibilityLabel: id,
  testID: id,
  systemImageName: 'circle',
  railAnchor: 'top',
  onPress: jest.fn(),
  ...extra,
});
const remove = action('delete', { destructive: true, railAnchor: 'bottom' });
/** The same screen while its other actions come, go, wait and finish. */
const states: readonly (readonly NavigationRouteAction[])[] = [
  [action('export'), remove],
  [action('start'), action('export'), remove],
  [action('save'), action('deny'), action('export'), remove],
  [
    action('save', { busy: true, disabled: true }),
    action('deny', { disabled: true }),
    action('export', { disabled: true }),
    { ...remove, disabled: true },
  ],
  // A publisher that registers after Delete.
  [action('export'), remove, action('late')],
  [action('a'), action('b'), action('c'), action('export'), remove],
];

const controller = createNavigationController<'root' | 'detail'>('root');
controller.push('detail');
const bar = (
  layout: NavigationRootLayout,
  pageActions: readonly NavigationRouteAction[],
) => (
  <NavigationRootLayoutContext.Provider value={layout}>
    <NavigationActionBar
      controller={controller}
      pageActions={pageActions}
      routeKey="detail"
      safeAreaHandledByParent
    />
  </NavigationRootLayoutContext.Provider>
);

async function walk(
  view: Awaited<ReturnType<typeof render>>,
  layout: NavigationRootLayout,
  width: number,
) {
  const places: PageActionPositions[] = [];
  for (const state of states) {
    await view.rerender(bar(layout, state));
    await measureBottomRow(width);
    const place = pageActionPositions(width);
    places.push(place);
    const direct = Object.keys(place).filter(id => id !== moreId);
    // Direct actions keep their order, which ends with Delete.
    const order = [
      ...state.map(({ id }) => id).filter(id => id !== 'delete'),
      'delete',
    ];
    expect(order.filter(id => direct.includes(id))).toEqual(direct);
    // An action that is not direct always has More.
    expect(moreId in place).toBe(direct.length < state.length);
    expect(new Set(Object.values(place)).size).toBe(
      direct.length + Number(moreId in place),
    );
  }
  return places;
}

test.each(['left', 'right'] as const)(
  'Delete keeps one place at every height of the %s rail',
  async railSide => {
    const rail = (windowHeight: number) =>
      ({
        placement: 'right',
        railSide,
        reservedRightWidth: 84,
        contentWidth: 382,
        windowHeight,
        railTopInset: 192,
        railBottomInset: 38,
        railRightInset: 12,
        systemBottomInset: 34,
      }) as const;
    const view = await render(bar(rail(700), states[0]!));
    const seen = new Set<boolean>();
    // One-point steps around each place where one more control fits.
    for (let height = 352; height <= 640; height += height % 60 < 12 ? 1 : 6) {
      const places = await walk(view, rail(height), 466);
      expect(pageActionLayout()).toBe(railSide);
      seen.add(expectSteadyDelete(places, 'delete', `${railSide} ${height}`));
    }
    expect([...seen].sort()).toEqual([false, true]);
  },
);

test('Delete keeps one place at every width of the bottom row', async () => {
  const layout = { placement: 'bottom', reservedRightWidth: 0 } as const;
  const view = await render(bar(layout, states[0]!));
  // Below 228pt Back, one action and More do not fit, and the row says so.
  for (let width = 228; width <= 480; width += 4) {
    const size = { width, height: 700, scale: 3, fontScale: 1 };
    await act(async () => Dimensions.set({ window: size, screen: size }));
    const places = await walk(view, layout, width);
    expect(pageActionLayout()).toBe('bottom');
    expect(expectSteadyDelete(places, 'delete', `bottom ${width}`)).toBe(true);
  }
});

test('an action alone on its screen needs no More', async () => {
  await render(
    bar(
      {
        placement: 'right',
        reservedRightWidth: 84,
        contentWidth: 382,
        windowHeight: 358,
        railTopInset: 192,
        railBottomInset: 38,
        railRightInset: 12,
        systemBottomInset: 34,
      },
      [remove],
    ),
  );
  expect(screen.getByTestId('delete')).toBeOnTheScreen();
  expect(screen.queryByTestId(moreId)).toBeNull();
});
