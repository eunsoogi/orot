import { render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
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

test('the React fallback requests touch pass-through for the right rail background', async () => {
  // The right rail overlaps the separate page action dock. Only its children
  // should intercept touches. The compact bottom surface keeps its default.
  const { rerender } = await render(
    <NavigationGlassSurface layoutMode="right" testID="navigation-surface">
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
});
