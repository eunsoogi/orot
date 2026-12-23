import '../../../test-support/mocks/safeArea';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { View } from 'react-native';
import type { ReactNode } from 'react';
import { ConfirmActionSheetSurface } from '../ConfirmActionSheetSurface';

const mockFallbackChrome = new Map<string, boolean>();
jest.mock('../../navigation/NavigationGlassSurface', () => {
  const actual = jest.requireActual('../../navigation/NavigationGlassSurface');
  const React = jest.requireActual('react');
  return {
    ...actual,
    NavigationGlassSurface: (props: { children: ReactNode }) => {
      for (const row of React.Children.toArray(props.children)) {
        for (const action of React.Children.toArray(row.props.children)) {
          mockFallbackChrome.set(action.props.testID, action.props.clearChrome);
        }
      }
      return React.createElement(actual.NavigationGlassSurface, props);
    },
  };
});

test.each(['left', 'right'] as const)(
  'only the measured %s confirmation rail clears native and fallback chrome',
  async side => {
    const confirm = jest.fn();
    await render(
      <ConfirmActionSheetSurface
        cancel={{
          id: 'page:cancel-fixture',
          label: 'Cancel',
          testID: 'cancel',
        }}
        confirm={{
          id: 'page:confirm-fixture',
          label: 'Confirm',
          testID: 'confirm',
        }}
        confirmDisabled={false}
        dockTestID="confirmation-dock"
        windowTestID="confirmation-window"
        onCancel={jest.fn()}
        onConfirm={confirm}
      >
        <View testID="confirmation-body" />
      </ConfirmActionSheetSurface>,
    );
    const sensor = screen.getByTestId('navigation-window-geometry-sensor', {
      includeHiddenElements: true,
    });
    const measure = (nativeEvent: object) =>
      fireEvent(sensor, 'geometryChange', { nativeEvent });
    const physical = {
      windowBounds: { x: 0, y: 0, width: 880, height: 760 },
      safeAreaInsets: {
        top: 34,
        right: 0,
        bottom: 16,
        left: side === 'left' ? 84 : 0,
      },
      reservedRegionsSupported: true,
      reservedRegions: [],
      navigationSide: side,
      navigationFrame: {
        x: side === 'left' ? 16 : 816,
        y: 42,
        width: 48,
        height: 670,
      },
    };
    const button = () => screen.getByTestId('confirm');
    const dock = () => screen.getByTestId('confirmation-dock');
    const receipt = '788359e3-eaaa-44b6-adf2-343a921ea405';
    await measure({ ...physical, hasHinge: true });
    expect(dock()).toHaveProp('layoutMode', side);
    const owner = dock().props.railActionOwner;
    expect(owner).toEqual(expect.any(String));
    expect(dock().props.actions[1]).toMatchObject({
      primary: true,
      clearChrome: true,
      disabled: false,
    });
    expect(mockFallbackChrome.get('confirm')).toBe(true);
    await fireEvent.press(button());
    expect(confirm).toHaveBeenCalledTimes(1);

    await measure({
      ...physical,
      hasHinge: true,
      attachedRailReceipt: receipt,
    });
    expect(dock()).toHaveProp('railActionOwner', owner);
    expect(button()).toBeEnabled();
    expect(dock().props.actions[1]).toMatchObject({
      primary: true,
      clearChrome: true,
    });
    await fireEvent.press(button());
    expect(confirm).toHaveBeenCalledTimes(2);

    await measure({ ...physical, hasHinge: false });
    // A titleless, unmeasured compact body cannot lend a floating top band.
    // The independently owned direct dock keeps its ordinary Glass chrome.
    expect(screen.queryByTestId('confirmation-dock-top-lane')).toBeNull();
    expect(dock()).toHaveProp('layoutMode', 'bottom');
    expect(dock().props.railActionOwner).toBeUndefined();
    expect(dock().props.actions[1]).toMatchObject({ primary: true });
    expect(dock().props.actions[1].clearChrome).toBeUndefined();
    expect(mockFallbackChrome.get('confirm')).toBe(false);
    expect(screen.getAllByTestId('confirm')).toHaveLength(1);
    await fireEvent.press(button());
    expect(confirm).toHaveBeenCalledTimes(3);
  },
);
