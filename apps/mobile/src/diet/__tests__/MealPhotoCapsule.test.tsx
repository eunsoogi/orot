import { render, screen, waitFor } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import { MealPhotoCapsule } from '../MealPhotoCapsule';

afterEach(() => jest.restoreAllMocks());

// White pixels yield the brightest composited scrim and therefore its lowest contrast.
const contrastOverWhite = (alpha: number) => {
  const linear = (component: number) =>
    ((component / 255 + 0.055) / 1.055) ** 2.4;
  const [red, green, blue] = [16, 19, 24].map(channel =>
    linear(alpha * channel + (1 - alpha) * 255),
  );
  const luminance = 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
  return 1.05 / (0.05 + luminance);
};

test('the photo capsule is translucent by default', async () => {
  await render(<MealPhotoCapsule testID="capsule" text="1/2" />);
  expect(screen.getByTestId('capsule')).toHaveStyle({
    backgroundColor: 'rgba(16,19,24,0.72)',
  });
  expect(contrastOverWhite(0.72)).toBeCloseTo(7.47, 2);
});

test('Reduce Transparency makes the photo capsule opaque', async () => {
  jest
    .spyOn(AccessibilityInfo, 'isReduceTransparencyEnabled')
    .mockResolvedValue(true);
  await render(<MealPhotoCapsule testID="capsule" text="1/2" />);
  await waitFor(() =>
    expect(screen.getByTestId('capsule')).toHaveStyle({
      backgroundColor: '#101318',
    }),
  );
  expect(screen.getByText('1/2')).toHaveStyle({ color: '#ffffff' });
  expect(contrastOverWhite(1)).toBeCloseTo(18.61, 2);
});
