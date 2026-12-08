import { render, screen, waitFor } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import { MealPhotoCapsule } from '../MealPhotoCapsule';

afterEach(() => jest.restoreAllMocks());

test('the photo capsule is translucent by default', async () => {
  await render(<MealPhotoCapsule testID="capsule" text="1/2" />);
  expect(screen.getByTestId('capsule')).toHaveStyle({
    backgroundColor: 'rgba(16,19,24,0.72)',
  });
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
});
