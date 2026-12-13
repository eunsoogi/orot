import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { StyleSheet, Text } from 'react-native';
import { FullScreenPhotoViewer } from '../../layout/FullScreenPhotoViewer';
import { NavigationGlassSurface } from '../NavigationGlassSurface';

jest.mock('react-native/Libraries/ReactNative/requireNativeComponent', () => {
  const mockNativeComponent = jest.requireActual(
    '@react-native/jest-preset/jest/mockNativeComponent',
  ).default;

  return {
    __esModule: true,
    default: (name: string) =>
      name === 'NavigationGlassView' ? null : mockNativeComponent(name),
  };
});

jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);
test.each(['left', 'right'] as const)(
  'the React fallback requests touch pass-through for the %s rail background',
  async side => {
    // The side rail overlaps the separate page action dock. Only its children
    // should intercept touches. The compact bottom surface keeps its default.
    const { rerender } = await render(
      <NavigationGlassSurface layoutMode={side} testID="navigation-surface">
        <Text>Back</Text>
      </NavigationGlassSurface>,
    );

    expect(screen.getByTestId('navigation-surface')).toHaveProp(
      'pointerEvents',
      'box-none',
    );
    expect(screen.getByText('Back')).toBeVisible();

    await rerender(
      <NavigationGlassSurface layoutMode="bottom" testID="navigation-surface">
        <Text>Back</Text>
      </NavigationGlassSurface>,
    );
    expect(
      screen.getByTestId('navigation-surface').props.pointerEvents,
    ).toBeUndefined();
  },
);

test('compact photo viewer renders a single 50pt Close without wrapper padding', async () => {
  const close = jest.fn();
  await render(
    <FullScreenPhotoViewer
      photoURI="file:///synthetic-photo.jpg"
      onClose={close}
      closeLabel="사진 닫기"
      imageLabel="합성 사진"
      testID="synthetic-photo"
    />,
  );
  const fallback = screen.getByTestId('synthetic-photo-close-surface');
  expect(StyleSheet.flatten(fallback.props.style)).toMatchObject({
    width: undefined,
    paddingHorizontal: 0,
    paddingTop: 0,
    paddingBottom: 0,
  });
  const button = within(fallback).getByRole('button', { name: '사진 닫기' });
  expect(StyleSheet.flatten(button.props.style)).toMatchObject({
    width: 50,
    height: 50,
  });
  expect(screen.getAllByRole('button')).toHaveLength(1);
  await fireEvent.press(button);
  expect(close).toHaveBeenCalledTimes(1);
});
