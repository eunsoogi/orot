import { act, render, screen } from '@testing-library/react-native';
import { ActionSheetIOS, StyleSheet, View } from 'react-native';
import { appColors } from '../../layout/appColors';
import { NavigationBottomPageActions } from '../NavigationBottomPageActions';
import {
  NavigationActionBar,
  type NavigationSurfaceProps,
} from '../NavigationActionBar';
import { createNavigationController } from '../navigationController';
import { NavigationPageActionDock } from '../NavigationPageActionDock';
import { fitsRailAnchorSplit } from '../navigationRailAnchorLayout';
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
const exportAction = action('export', {
  emphasis: 'secondary',
  railAnchor: 'top',
});
const deleteAction = action('delete', {
  destructive: true,
  railAnchor: 'bottom',
});

test('a top export and a bottom delete split only from 422pt on the right rail', () => {
  const fits = (windowHeight: number, railSide?: 'left' | 'right') =>
    fitsRailAnchorSplit({
      layout: { ...duo, windowHeight, railSide },
      actionCount: 2,
    });
  // 192 + 60 (Back and next-control pitch) + 2 × 60 + 12 + 38 = 422.
  expect(fits(422)).toBe(true);
  for (const height of [358, 400, 421]) expect(fits(height)).toBe(false);
  expect(fits(678, 'left')).toBe(false);
  expect(
    fitsRailAnchorSplit({ layout: duo, actionCount: 1, height: 374 }),
  ).toBe(true);
});

test.each([358, 400, 421])(
  'at %ipt the export moves to the body and the rail keeps only the delete at its end',
  async windowHeight => {
    const layout = { ...duo, windowHeight };
    // The screen contract: register the top action only when the split fits.
    const pageActions = fitsRailAnchorSplit({ layout, actionCount: 2 })
      ? [exportAction, deleteAction]
      : [deleteAction];
    const controller = createNavigationController<'root' | 'detail'>('root');
    controller.push('detail');
    await render(
      <NavigationRootLayoutContext.Provider value={layout}>
        <NavigationActionBar
          controller={controller}
          pageActions={pageActions}
          routeKey="detail"
          safeAreaHandledByParent
        />
      </NavigationRootLayoutContext.Provider>,
    );
    const dock = screen.getByTestId('navigation-page-action-surface');
    expect(dock.props.actions).toEqual([
      expect.objectContaining({ id: 'page:delete', destructive: true }),
    ]);
    expect(dock.props.railBottomInset).toBe(38);
    expect(dock.props.railTopInset).toBe(windowHeight - 38 - 48);
  },
);

test('a destructive action merged into More stays marked destructive', async () => {
  let dispatch: NavigationSurfaceProps['onAction'];
  function Surface({ onAction, testID }: NavigationSurfaceProps) {
    dispatch = onAction;
    return <View testID={testID} />;
  }
  const show = jest
    .spyOn(ActionSheetIOS, 'showActionSheetWithOptions')
    .mockImplementation(() => undefined);
  const dismiss = jest
    .spyOn(ActionSheetIOS, 'dismissActionSheet')
    .mockImplementation(() => undefined);
  const view = await render(
    <NavigationPageActionDock
      actions={[action('save'), exportAction, deleteAction]}
      capacity={1}
      disabled={false}
      isDarkAppearance={false}
      isRail
      routeKey="detail"
      surface={Surface}
      surfaceProps={{}}
    />,
  );
  await act(async () =>
    dispatch?.({ nativeEvent: { id: 'page:overflow' } } as Parameters<
      NonNullable<typeof dispatch>
    >[0]),
  );
  expect(show).toHaveBeenCalledWith(
    expect.objectContaining({
      options: ['save', 'export', 'delete', expect.any(String)],
      destructiveButtonIndex: [2],
    }),
    expect.any(Function),
  );
  await view.unmount();
  show.mockRestore();
  dismiss.mockRestore();
});

test.each([false, true])(
  'the bottom fallback keeps save, delete and export clear with distinct glyphs (dark: %s)',
  async isDarkAppearance => {
    function Surface({ children, testID }: NavigationSurfaceProps) {
      return <View testID={testID}>{children}</View>;
    }
    await render(
      <NavigationBottomPageActions
        actions={[action('save'), exportAction, deleteAction]}
        disabled={false}
        height={60}
        includeMore={false}
        isDarkAppearance={isDarkAppearance}
        onMore={jest.fn()}
        surface={Surface}
      />,
    );
    for (const [id, color] of [
      ['save', appColors.primaryText],
      ['delete', appColors.danger],
      ['export', appColors.text],
    ] as const) {
      const button = screen.getByTestId(id);
      const style = StyleSheet.flatten(button.props.style);
      expect(style.backgroundColor).toBeUndefined();
      if (!isDarkAppearance) expect(style.borderColor).toBe(appColors.border);
      expect(button.children[0]).toHaveProp('tintColor', color);
    }
  },
);
