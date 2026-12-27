import '../../../test-support/mocks/safeArea';
import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { ActionSheetIOS, Dimensions, View } from 'react-native';
import { NavigationRouteAdapter } from '../NavigationRouteAdapter';
import { createNavigationController } from '../navigationController';
import {
  emitKeyboard,
  installKeyboardReturnHarness,
  keyboardEvent,
} from '../testSupport/keyboardReturnHarness';
import { openGeometry } from '../testSupport/navigationOpenGeometry';
import { attached, keyboardBelow } from '../testSupport/physicalRailHarness';
import { useNavigationRouteActions } from '../useNavigationRouteActions';

const railID = 'navigation-right-rail';
const moreID = 'navigation-page-action-overflow';
const escapeID = 'navigation-unfit-rail-escape';
const topID = 'navigation-top-chrome';

/** A route page whose only shell action is Add. */
function OneActionPage({ onAdd }: { readonly onAdd: () => void }) {
  useNavigationRouteActions([
    {
      id: 'add',
      label: 'Add',
      accessibilityLabel: 'Add',
      testID: 'one-action-add',
      systemImageName: 'plus',
      onPress: onAdd,
    },
  ]);
  return <View testID="one-action-page" />;
}

afterEach(() => jest.restoreAllMocks());

test('a routed page keeps its one Add action reachable through the narrow rail escape', async () => {
  installKeyboardReturnHarness();
  const originalWindow = Dimensions.get('window');
  const originalScreen = Dimensions.get('screen');
  const onAdd = jest.fn();
  try {
    const geometry = attached('right', openGeometry);
    const root = { ...originalWindow, ...geometry.windowBounds };
    Dimensions.set({ window: root, screen: root });
    const keyboard = keyboardBelow(geometry, 182);
    const controller = createNavigationController('one-action');
    const menu = jest
      .spyOn(ActionSheetIOS, 'showActionSheetWithOptions')
      .mockImplementation(() => {});
    const view = await render(
      <NavigationRouteAdapter controller={controller} compactChrome>
        {() => <OneActionPage onAdd={onAdd} />}
      </NavigationRouteAdapter>,
    );
    await fireEvent(
      screen.getByTestId('navigation-keyboard-avoiding-root'),
      'layout',
      {
        persist: () => {},
        nativeEvent: { layout: geometry.windowBounds },
      },
    );
    const sensor = screen.getByTestId('navigation-window-geometry-sensor', {
      includeHiddenElements: true,
    });
    await fireEvent(sensor, 'geometryChange', { nativeEvent: geometry });
    expect(screen.getByTestId('one-action-add')).toBeVisible();
    await fireEvent(sensor, 'geometryChange', {
      nativeEvent: { ...geometry, dockedKeyboardFrame: keyboard },
    });
    await emitKeyboard(
      'keyboardWillShow',
      keyboardEvent({
        screenX: keyboard.x,
        screenY: keyboard.y,
        width: keyboard.width,
        height: keyboard.height,
      }),
    );
    expect(screen.getByTestId('navigation-keyboard-avoiding-root')).toHaveStyle(
      { paddingBottom: keyboard.height },
    );
    const escape = screen.getByTestId(escapeID);
    expect(screen.getByTestId(railID)).toHaveProp('layoutMode', 'right');
    expect(screen.queryByTestId(topID)).toBeNull();
    expect(screen.queryByTestId('one-action-add')).toBeNull();
    expect(screen.getByTestId('one-action-page')).toBeVisible();
    const trigger = within(escape).getByTestId(moreID);
    await fireEvent.press(trigger);
    const [menuOptions, choose] = menu.mock.calls[0]!;
    expect(menuOptions.options.filter(label => label === 'Add')).toHaveLength(
      1,
    );
    await act(() => choose(menuOptions.options.indexOf('Add')));
    expect(onAdd).toHaveBeenCalledTimes(1);
    const latePress = trigger.props.onGlassIconPress as () => void;
    await view.unmount();
    await act(() => latePress());
    expect(menu).toHaveBeenCalledTimes(1);
  } finally {
    await act(() => {
      Dimensions.set({ window: originalWindow, screen: originalScreen });
    });
  }
});
