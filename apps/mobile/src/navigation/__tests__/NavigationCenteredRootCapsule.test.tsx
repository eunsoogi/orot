import { render, screen } from '@testing-library/react-native';
import { StyleSheet, View } from 'react-native';
import { NavigationBarHost } from '../NavigationBarHost';

test('centers navigation only when it is the only bottom root group', async () => {
  const props = {
    hostStyle: {},
    isRightRail: false,
    keyboardVisible: false,
    hasRootTabs: true,
    pageLeft: 0,
    pageWidth: 80,
    safeAreaHandledByParent: true,
    singleRow: true,
    surfacePosition: <View testID="capsule" />,
  };
  const { rerender } = await render(
    <NavigationBarHost {...props} pageDock={null} />,
  );
  const rowStyle = () =>
    StyleSheet.flatten(
      screen.getByTestId('navigation-bottom-single-row').props.style,
    );
  expect(rowStyle().justifyContent).toBe('center');
  await rerender(<NavigationBarHost {...props} pageDock={<View />} />);
  expect(rowStyle().justifyContent).toBeUndefined();
  await rerender(<NavigationBarHost {...props} pageDock={null} isRightRail />);
  expect(rowStyle().justifyContent).toBeUndefined();
});
