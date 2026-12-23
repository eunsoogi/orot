import '../../../test-support/mocks/safeArea';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { Text, StyleSheet } from 'react-native';
import { ConfirmActionSheetSurface } from '../../layout/ConfirmActionSheetSurface';
import { resolveAppColors } from '../../layout/appColors';
import { NavigationActionButton } from '../NavigationActionButton';
import { NavigationGlassSurface } from '../NavigationGlassSurface';
import { openGeometry } from '../testSupport/navigationOpenGeometry';

const action = {
  id: 'page:submit',
  label: 'Submit',
  accessibilityLabel: 'Submit',
  accessibilityHint: 'Confirms the current draft',
  testID: 'submit-action',
  systemImageName: 'checkmark',
  primary: true,
  disabled: true,
  busy: true,
};

test('uses neutral chrome on navigation and a measured confirmation rail without enabling an invalid confirm', async () => {
  const confirm = jest.fn();
  await render(
    <>
      <NavigationGlassSurface testID="nav-host" clearChrome actions={[action]}>
        <Text>Navigation</Text>
      </NavigationGlassSurface>
      <ConfirmActionSheetSurface
        cancel={{ id: 'page:cancel', label: 'Cancel', testID: 'cancel' }}
        confirm={{ id: 'page:confirm', label: 'Confirm', testID: 'confirm' }}
        confirmDisabled
        onCancel={jest.fn()}
        onConfirm={confirm}
        dockTestID="confirm-host"
        windowTestID="confirm-window"
      >
        <Text>Sheet body</Text>
      </ConfirmActionSheetSurface>
    </>,
  );
  expect(screen.getByTestId('nav-host').props.actions).toEqual([
    { ...action, clearChrome: true },
  ]);
  expect(screen.queryByTestId('confirm-host-top-lane')).toBeNull();
  const direct = screen.getByTestId('confirm-host');
  expect(direct).toHaveProp('layoutMode', 'bottom');
  expect(direct.props.actions[1].clearChrome).toBeUndefined();
  expect(screen.getByRole('button', { name: 'Confirm' })).toBeDisabled();
  await fireEvent(
    screen.getByTestId('navigation-window-geometry-sensor', {
      includeHiddenElements: true,
    }),
    'geometryChange',
    {
      nativeEvent: {
        ...openGeometry,
        viewportBounds: { ...openGeometry.windowBounds, y: 110, height: 559 },
        navigationSide: 'right',
        navigationFrame: { x: 885, y: 130, width: 48, height: 480 },
      },
    },
  );
  const sheet = screen.getByTestId('confirm-host');
  expect(sheet).toHaveProp('railAvailableHeight', 559);
  expect(screen.queryByTestId('confirm-host-top-lane')).toBeNull();
  const confirmAction = sheet.props.actions.find(
    (item: { id: string }) => item.id === 'page:confirm',
  );
  expect(confirmAction).toMatchObject({
    primary: true,
    disabled: true,
    clearChrome: true,
  });
  await fireEvent(sheet, 'action', {
    nativeEvent: {
      id: 'page:confirm',
      railActionOwner: sheet.props.railActionOwner,
    },
  });
  expect(confirm).not.toHaveBeenCalled();
});

test.each(['light', 'dark'] as const)(
  'keeps the old fallback fill outside chrome and accessible state inside (%s)',
  async appearance => {
    const press = jest.fn();
    const common = {
      accessibilityLabel: 'Confirm',
      disabled: true,
      busy: true,
      isDarkAppearance: appearance === 'dark',
      primary: true,
      onPress: press,
    };
    await render(
      <>
        <NavigationActionButton {...common} testID="legacy-confirm" />
        <NavigationActionButton
          {...common}
          clearChrome
          testID="chrome-confirm"
        />
      </>,
    );
    expect(
      StyleSheet.flatten(screen.getByTestId('legacy-confirm').props.style)
        .backgroundColor,
    ).toBe(resolveAppColors(appearance).primaryAction);
    const chrome = screen.getByTestId('chrome-confirm');
    expect(
      StyleSheet.flatten(chrome.props.style).backgroundColor,
    ).toBeUndefined();
    expect(chrome.props.accessibilityState).toMatchObject({
      busy: true,
      disabled: true,
    });
    await fireEvent.press(chrome);
    expect(press).not.toHaveBeenCalled();
  },
);
