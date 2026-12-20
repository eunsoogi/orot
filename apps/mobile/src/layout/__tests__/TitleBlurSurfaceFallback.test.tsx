import { render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import { appColors } from '../appColors';
import { appRadii } from '../appRadii';
import { NativeGlassBackdrop } from '../NativeGlassBackdrop';
import { TitleBlurSurface } from '../TitleBlurSurface';

// Load the backdrop as a host without the UIKit material, which is the path
// that must stay opaque; UIKit applies the same inset under Reduce Transparency.
jest.mock('../NativeGlassBackdrop', () => {
  const { Platform } = jest.requireActual('react-native');
  const os = Platform.OS;
  Platform.OS = 'android';
  try {
    return jest.requireActual('../NativeGlassBackdrop');
  } finally {
    Platform.OS = os;
  }
});

test('the opaque fallback fills with the screen canvas, hidden, passive and above the feather', async () => {
  await render(
    <TitleBlurSurface
      initialHeight={66}
      reach={52}
      solidBottomInset={40}
      materialFrameTestID="frame"
      materialTestID="material"
    >
      <Text>Synthetic title</Text>
    </TitleBlurSurface>,
  );
  const hidden = { includeHiddenElements: true };
  const frame = screen.getByTestId('frame', hidden);
  expect(frame.props.accessibilityElementsHidden).toBe(true);
  expect(frame.props.importantForAccessibility).toBe('no-hide-descendants');
  expect(frame.props.pointerEvents).toBe('none');
  expect(screen.queryByTestId('material')).toBeNull();
  const material = screen.getByTestId('material', hidden);
  expect(material.type).toBe('View');
  // The screen canvas, never a lighter surface: no gray band over an empty
  // canvas, while the title stays on its normal background.
  expect(material).toHaveStyle({
    backgroundColor: appColors.background,
    bottom: 40,
  });
  expect(material.props.pointerEvents).toBe('none');
  expect(screen.getByText('Synthetic title')).toBeVisible();
});

test('a boxed marker uses a rounded opaque view only when native Glass is absent', async () => {
  await render(
    <NativeGlassBackdrop
      testID="box"
      roundedBoxCornerRadius={appRadii.glass}
    />,
  );
  const fallback = screen.getByTestId('box');
  expect(fallback.type).toBe('View');
  expect(fallback).toHaveStyle({
    backgroundColor: appColors.surface,
    borderRadius: appRadii.glass,
  });
  expect(fallback.props.pointerEvents).toBe('none');
});
