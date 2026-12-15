import { fireEvent, render, screen } from '@testing-library/react-native';
import { t } from '../../i18n';
import { MealDetailPhotoPreview } from '../MealDetailPhotoPreview';

const onOpen = jest.fn();
const onMove = jest.fn();
const label = (count: number) => t('diet.photoLabel', { index: 1, count });

beforeEach(() => jest.clearAllMocks());

test('a lone missing photo reads its actual placeholder without extra actions', async () => {
  await render(
    <MealDetailPhotoPreview
      photoId="synthetic"
      file={undefined}
      selected
      index={0}
      count={1}
      onMove={onMove}
      onOpen={onOpen}
    />,
  );
  const missing = t('diet.photoMissing');
  const photo = screen.getByRole('image', { name: `${label(1)}. ${missing}` });
  expect(photo.props.accessibilityActions).toBeUndefined();
  expect(screen.getByText(missing)).toBeVisible();
  await fireEvent(photo, 'accessibilityAction', {
    nativeEvent: { actionName: 'increment' },
  });
  await fireEvent.press(photo);
  expect(onMove).not.toHaveBeenCalled();
  expect(onOpen).not.toHaveBeenCalled();
});

test('a selected multi-photo preview opens only its good pixels and retains navigation after decoding fails', async () => {
  await render(
    <MealDetailPhotoPreview
      photoId="synthetic"
      file={undefined}
      stamp={{
        status: 'ready',
        stamped: 'file:///synthetic-photo.jpg',
        version: 'one',
      }}
      uri="file:///synthetic-photo.jpg"
      selected
      index={0}
      count={2}
      onMove={onMove}
      onOpen={onOpen}
    />,
  );
  const photo = screen.getByRole('button', { name: label(2) });
  await fireEvent.press(photo);
  expect(onOpen).toHaveBeenCalledTimes(1);
  await fireEvent(
    screen.getByTestId('diet-meal-photo-synthetic-image'),
    'error',
  );
  const failed = t('diet.photoStampDisplayFailed');
  const unavailable = screen.getByRole('image', {
    name: `${label(2)}. ${failed}`,
  });
  expect(screen.getByText(failed)).toBeVisible();
  await fireEvent.press(unavailable);
  await fireEvent(unavailable, 'accessibilityAction', {
    nativeEvent: { actionName: 'increment' },
  });
  expect(onOpen).toHaveBeenCalledTimes(1);
  expect(onMove).toHaveBeenCalledWith(1);
});
