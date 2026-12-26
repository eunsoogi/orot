import '../../../test-support/mocks/safeArea';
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
    // The local override replaces the Jest setup adapter entirely. Exercise
    // both React fallbacks instead of returning an inert mock UIKit icon.
    default: (name: string) =>
      name === 'NavigationGlassView' || name === 'GlassIconButton'
        ? null
        : mockNativeComponent(name),
  };
});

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

test('compact photo viewer renders a single accessible Close in its safe overlay', async () => {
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
  const controls = screen.getByTestId('synthetic-photo-controls');
  expect(controls).toHaveProp('pointerEvents', 'box-none');
  expect(screen.queryByTestId('synthetic-photo-close-surface')).toBeNull();
  const button = within(controls).getByRole('button', { name: '사진 닫기' });
  expect(StyleSheet.flatten(button.props.style)).toMatchObject({
    width: 44,
    height: 44,
  });
  expect(screen.getAllByRole('button')).toHaveLength(1);
  await fireEvent.press(button);
  expect(close).toHaveBeenCalledTimes(1);
});
