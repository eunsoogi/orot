import { render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { appColors } from '../../layout/appColors';
import { NavigationActionBar } from '../NavigationActionBar';
import { NavigationActionButton } from '../NavigationActionButton';
import { pageActionDescriptor } from '../navigationActionDescriptor';
import { createNavigationController } from '../navigationController';
import { navigationRailAnchorInsets } from '../navigationRailAnchorLayout';
import { NavigationRootLayoutContext } from '../navigationRootLayout';
import type { NavigationRouteAction } from '../useNavigationPrimaryAction';

const duo = {
  placement: 'right',
  reservedRightWidth: 84,
  contentWidth: 382,
  windowHeight: 678,
  railTopInset: 192,
  railBottomInset: 38,
  railRightInset: 12,
  systemBottomInset: 34,
} as const;

const action = (
  id: string,
  extra: Partial<NavigationRouteAction> = {},
): NavigationRouteAction => ({
  id,
  label: id,
  accessibilityLabel: id,
  testID: id,
  onPress: jest.fn(),
  ...extra,
});

test('descriptors keep primary by default and let destructive or secondary opt out', () => {
  expect(pageActionDescriptor(action('add'), false)).toEqual(
    expect.objectContaining({
      primary: true,
      destructive: false,
      railAnchor: 'default',
    }),
  );
  expect(
    pageActionDescriptor(
      action('delete', { destructive: true, railAnchor: 'bottom' }),
      false,
    ),
  ).toEqual(
    expect.objectContaining({
      primary: false,
      destructive: true,
      railAnchor: 'bottom',
    }),
  );
  expect(
    pageActionDescriptor(
      action('export', { emphasis: 'secondary', railAnchor: 'top' }),
      false,
    ),
  ).toEqual(expect.objectContaining({ primary: false, railAnchor: 'top' }));
});

test('the fallback destructive control uses danger tokens even when primary', async () => {
  await render(
    <NavigationActionButton
      accessibilityLabel="이 식사 삭제"
      destructive
      disabled={false}
      isDarkAppearance={false}
      onPress={jest.fn()}
      primary
      rail
      symbol="trash"
      testID="delete"
    />,
  );
  const style = StyleSheet.flatten(screen.getByTestId('delete').props.style);
  expect(style.backgroundColor).toBe(appColors.dangerSurface);
  expect(style.borderColor).toBe(appColors.danger);
  expect(style.backgroundColor).not.toBe(appColors.primaryAction);
});

function renderDetail(pageActions: readonly NavigationRouteAction[]) {
  const controller = createNavigationController<'root' | 'detail'>('root');
  controller.push('detail');
  return render(
    <NavigationRootLayoutContext.Provider value={duo}>
      <NavigationActionBar
        controller={controller}
        pageActions={pageActions}
        routeKey="detail"
        safeAreaHandledByParent
      />
    </NavigationRootLayoutContext.Provider>,
  );
}

test('a lone bottom-anchored delete keeps the legacy rail-end slot', async () => {
  await renderDetail([
    action('delete', { destructive: true, railAnchor: 'bottom' }),
  ]);
  const dock = screen.getByTestId('navigation-page-action-surface');
  // Back is pinned at the safe top; the one task holds the rail end (678 - 38 - 48).
  expect(dock.props.railBottomInset).toBe(38);
  expect(dock.props.railTopInset).toBe(592);
  expect(dock.props.actions).toEqual([
    expect.objectContaining({ id: 'page:delete', destructive: true }),
  ]);
});

test('top and bottom anchors split one dock one shared pitch after Back and at the rail end', async () => {
  await renderDetail([
    action('delete', { destructive: true, railAnchor: 'bottom' }),
    action('export', { emphasis: 'secondary', railAnchor: 'top' }),
  ]);
  const dock = screen.getByTestId('navigation-page-action-surface');
  // Back and the first adjacent task use the same 60pt center pitch as root page actions.
  expect(dock.props.railTopInset).toBe(252);
  expect(dock.props.railBottomInset).toBe(38);
  expect(screen.getByTestId('export')).toBeTruthy();
  expect(screen.getByTestId('delete')).toBeTruthy();
});

test('anchors fall back to the legacy allocation when the split cannot fit', () => {
  const legacy = { capacity: 1, pageTopInset: 300, pageBottomInset: 38 };
  const actions = [
    { railAnchor: 'top' as const },
    { railAnchor: 'bottom' as const },
  ];
  const insets = (height: number, railSide?: 'left' | 'right') =>
    navigationRailAnchorInsets({
      layout: { ...duo, windowHeight: height, railSide },
      height,
      bottomInset: 38,
      hasRootTabs: false,
      hasContextualBack: true,
      actions,
      legacy,
    });
  // 252 + 2 × 60 + 12 + 38 = 422.
  expect(insets(422).split).toBe(true);
  expect(insets(421)).toEqual(
    expect.objectContaining({ split: false, railTopInset: 300 }),
  );
  expect(insets(678, 'left').split).toBe(false);
  expect(
    navigationRailAnchorInsets({
      layout: duo,
      height: 678,
      bottomInset: 38,
      hasRootTabs: true,
      hasContextualBack: false,
      actions,
      legacy,
    }).split,
  ).toBe(false);
});
