import '../../../test-support/mocks/hiddenSymbols';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet, View } from 'react-native';
import { NavigationPageActionDock } from '../NavigationPageActionDock';
import { NavigationGlassSurface } from '../NavigationGlassSurface';
import { NavigationRailBackPosition } from '../NavigationSurfacePosition';
import type { NavigationSurface } from '../NavigationActionBar';
import {
  navigationRailPresentation,
  navigationRailSurfaceProps,
} from '../navigationRailPresentation';
import {
  BOTTOM_NAVIGATION_ROOT_LAYOUT,
  NavigationRootLayoutContext,
} from '../navigationRootLayout';
import { useNavigationActionPlacement } from '../useNavigationActionPlacement';
import { useNavigationPageRailCapacity } from '../useNavigationPageRailCapacity';
import type { NavigationRouteAction } from '../useNavigationPrimaryAction';

jest.mock('../useNavigationActionPlacement', () => ({
  useNavigationActionPlacement: jest.fn(() => 'contextual'),
}));

const layout = (railSide: 'left' | 'right') =>
  ({
    placement: 'right',
    railSide,
    reservedRightWidth: railSide === 'right' ? 72 : 0,
    reservedLeftWidth: railSide === 'left' ? 72 : 0,
    contentWidth: 620,
    windowHeight: 760,
    railTopInset: 180,
    railBottomInset: 40,
    railRightInset: 12,
    systemBottomInset: 20,
  }) as const;
const Surface: NavigationSurface = ({ children }) => <View>{children}</View>;
const press = jest.fn();
const actions: NavigationRouteAction[] = [
  {
    id: 'share',
    label: '공유',
    accessibilityLabel: '공유',
    testID: 'test-route-share',
    railAnchor: 'top',
    onPress: press,
  },
  {
    id: 'delete',
    label: '삭제',
    accessibilityLabel: '삭제',
    testID: 'test-route-delete',
    destructive: true,
    railAnchor: 'bottom',
    onPress: jest.fn(),
  },
];

function Example({ side }: { readonly side: 'left' | 'right' }) {
  const admission = useNavigationPageRailCapacity({
    rootTabs: false,
    actionCount: actions.length,
  });
  const current = layout(side);
  const rail = navigationRailPresentation(
    current,
    0,
    false,
    1,
    actions.length,
    true,
    actions,
  );
  return (
    <View>
      <View
        testID="route-rail-admission"
        accessibilityLabel={String(admission.admitted)}
      />
      <NavigationRailBackPosition
        insets={navigationRailSurfaceProps(
          current,
          rail.height,
          rail.bottomInset,
          rail.pageLayout?.navigationTopInset,
          true,
        )}
        showBack
      >
        <View testID="test-route-back" />
      </NavigationRailBackPosition>
      <NavigationPageActionDock
        actions={actions}
        capacity={admission.capacity}
        disabled={false}
        isDarkAppearance={false}
        isRail
        routeKey="detail"
        surface={Surface}
        surfaceProps={{
          layoutMode: side,
          railTopInset: rail.pageDock.railTopInset,
          railBottomInset: rail.pageDock.railBottomInset,
          railRightInset: 12,
        }}
      />
    </View>
  );
}

test.each(['left', 'right'] as const)(
  'keeps fallback Back, Share and Delete on the measured %s edge',
  async side => {
    const current = layout(side);
    await render(
      <NavigationRootLayoutContext.Provider value={current}>
        <Example side={side} />
      </NavigationRootLayoutContext.Provider>,
    );
    expect(
      screen.getByTestId('route-rail-admission').props.accessibilityLabel,
    ).toBe('true');
    const position = (id: string) =>
      StyleSheet.flatten(screen.getByTestId(id).parent?.props.style);
    expect(position('test-route-back')).toMatchObject({ [side]: 12 });
    expect(position('test-route-share')).toMatchObject({ [side]: 12 });
    expect(position('test-route-delete')).toMatchObject({ [side]: 12 });
    expect(position('test-route-share').top).toEqual(expect.any(Number));
    expect(position('test-route-delete').bottom).toEqual(expect.any(Number));
    expect(position('test-route-delete').top).toBeUndefined();
    await fireEvent.press(screen.getByTestId('test-route-share'));
    expect(press).toHaveBeenCalledTimes(1);
    press.mockClear();
  },
);

test('pending compact and keyboard states keep the same registered route scope', async () => {
  function Admission() {
    const result = useNavigationPageRailCapacity({
      rootTabs: false,
      actionCount: actions.length,
    });
    return (
      <View testID="admission" accessibilityLabel={JSON.stringify(result)} />
    );
  }
  const tree = () => (
    <NavigationRootLayoutContext.Provider value={BOTTOM_NAVIGATION_ROOT_LAYOUT}>
      <Admission />
    </NavigationRootLayoutContext.Provider>
  );
  const view = await render(tree());
  expect(screen.getByTestId('admission').props.accessibilityLabel).toBe(
    '{"admitted":true,"capacity":0}',
  );
  jest.mocked(useNavigationActionPlacement).mockReturnValueOnce('header');
  await view.rerender(tree());
  expect(screen.getByTestId('admission').props.accessibilityLabel).toBe(
    '{"admitted":false,"capacity":0}',
  );
  for (const side of ['left', 'right'] as const) {
    const result = navigationRailPresentation(
      layout(side),
      520,
      false,
      1,
      actions.length,
      true,
      actions,
    );
    expect(result.rightLayout?.railSide).toBe(side);
    expect(result.keyboardSuspended).toBe(true);
  }
});

test('the native adapter delivers only a live left-rail route action', async () => {
  const nativeShare = jest.fn();
  const ownActions = [{ ...actions[0]!, onPress: nativeShare }, actions[1]!];
  const present = (owner: string, disabled = false) => (
    <NavigationPageActionDock
      key={owner}
      actions={ownActions}
      capacity={2}
      disabled={disabled}
      isDarkAppearance={false}
      isRail
      routeKey={owner}
      surface={NavigationGlassSurface}
      surfaceProps={{
        layoutMode: 'left',
        railTopInset: 300,
        railBottomInset: 40,
        railRightInset: 12,
        railAvailableHeight: 760,
      }}
    />
  );
  const host = await render(present('first'));
  const surface = () => screen.getByTestId('navigation-page-action-surface');
  expect(surface().props.layoutMode).toBe('left');
  expect(surface().props.actions).toEqual([
    expect.objectContaining({ id: 'page:share', railAnchor: 'top' }),
    expect.objectContaining({ id: 'page:delete', destructive: true }),
  ]);
  const { onAction: original, railActionOwner } = surface().props;
  await fireEvent.press(screen.getByTestId('test-route-share'));
  expect(nativeShare).toHaveBeenCalledTimes(1);
  // A real old surface owner must not be mistaken for the new route's enabled button.
  await host.rerender(present('second'));
  expect(surface().props.railActionOwner).not.toBe(railActionOwner);
  const stale = { nativeEvent: { id: 'page:share', railActionOwner } };
  original(stale);
  await fireEvent(surface(), 'action', stale);
  expect(nativeShare).toHaveBeenCalledTimes(1);
  await fireEvent.press(screen.getByTestId('test-route-share'));
  expect(nativeShare).toHaveBeenCalledTimes(2);
  await host.rerender(present('second', true));
  await fireEvent(surface(), 'action', {
    nativeEvent: {
      id: 'page:share',
      railActionOwner: surface().props.railActionOwner,
    },
  });
  expect(nativeShare).toHaveBeenCalledTimes(2);
});
