import { render, screen } from '@testing-library/react-native';
import { View } from 'react-native';
import { NavigationActionButton } from '../NavigationActionButton';
import { NavigationGlassFallbackSurface } from '../NavigationGlassFallbackSurface';

// The shared title blur runs behind the side rail; only its controls are opaque.
test('the fallback side rail stays clear while its control keeps a surface', async () => {
  await render(
    <NavigationGlassFallbackSurface layoutMode="right" testID="rail">
      <NavigationActionButton
        accessibilityLabel="Synthetic back"
        symbol="chevron.backward"
        onPress={jest.fn()}
        disabled={false}
        isDarkAppearance={false}
        rail
        testID="back"
      />
    </NavigationGlassFallbackSurface>,
  );
  expect(screen.getByTestId('rail')).toHaveStyle({
    backgroundColor: 'transparent',
  });
  expect(screen.getByTestId('back')).toHaveStyle({
    backgroundColor: '#ffffff',
  });
  await render(
    <NavigationGlassFallbackSurface layoutMode="bottom" testID="bar">
      <View />
    </NavigationGlassFallbackSurface>,
  );
  // The bottom bar keeps its opaque panel.
  expect(screen.getByTestId('bar')).toHaveStyle({ backgroundColor: '#ffffff' });
});
