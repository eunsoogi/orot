import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Alert } from 'react-native';
import { mealIdsFor } from '../dietRegistration';
import { formatMealPhotoTime, formatMealTimestamp } from '../dietFormat';
import { mealPhotoStampRequest } from '../mealPhotoStamps';
import { MealDetailRoute } from '../MealDetailRoute';
import { mealPhotoNative } from '../mealPhotoNative';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';
import { preparedPhoto } from '../testSupport/dietTestSupport';

jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: jest.fn(),
}));
jest.mock('../mealPhotoNative', () => ({
  ...jest.requireActual('../mealPhotoNative'),
  mealPhotoNative: jest.fn(),
}));

test('the capture value tracks the exact current photo, and a changed page retires photo removal', async () => {
  const fixture = await dietScreenFixture();
  jest.mocked(mealPhotoNative).mockReturnValue(fixture.native);
  const photos = [
    {
      ...preparedPhoto('a'),
      capturedAt: '2026-12-07T04:00:00.000Z',
      utcOffsetMinutes: 540,
      timeSource: 'exif' as const,
    },
    {
      ...preparedPhoto('b'),
      capturedAt: '2026-12-07T10:00:00.000Z',
      utcOffsetMinutes: 0,
      timeSource: 'imported' as const,
    },
  ];
  for (const photo of photos) fixture.store(photo.id);
  const drafts = [{ key: photos[0]!.id, photos }];
  const mealId = mealIdsFor(drafts)();
  await fixture.repository.saveDrafts(
    drafts,
    mealIdsFor(drafts),
    '2026-12-07T12:00:00.000Z',
  );
  const existing = (await fixture.repository.readMeal(mealId))!;
  const adjusted = '2026-12-07T13:00:00.000Z';
  await fixture.repository.updateMeal({
    ...existing.meal,
    occurredAt: adjusted,
    timeSource: 'manual',
  });
  fixture.session.update({ openMealId: mealId });
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  const view = await render(
    <DietProviders repository={fixture.repository} session={fixture.session}>
      <MealDetailRoute actions={fixture.actions} />
    </DietProviders>,
  );
  try {
    const capture = () => screen.getByTestId('diet-meal-photo-time-value');
    const first = existing.photos[0]!;
    await screen.findByTestId('diet-meal-photo-time-value');
    expect(capture()).toHaveTextContent(formatMealPhotoTime(first)!);
    expect(capture()).toHaveTextContent(/사진 촬영 시각.*UTC\+09:00/u);
    expect(mealPhotoStampRequest(first)?.text).toMatch(/^13:00\n/u);
    expect(screen.queryByTestId('diet-meal-photo-capture-time')).toBeNull();
    expect(screen.getByTestId('diet-meal-time-value')).toHaveTextContent(
      formatMealTimestamp(adjusted, existing.meal.utcOffsetMinutes),
    );
    expect(screen.getByTestId('diet-meal-add-photo')).toHaveAccessibleName(
      '사진 추가',
    );
    const remove = screen.getByTestId('diet-meal-remove-photo');
    expect(remove).toHaveAccessibleName('이 사진 빼기');
    await fireEvent.press(remove);
    const accept = alert.mock.calls
      .at(-1)?.[2]
      ?.find(button => button.style === 'destructive')?.onPress;
    expect(accept).toBeDefined();
    await fireEvent(
      screen.getByTestId('diet-meal-photo-open-' + first.id),
      'accessibilityAction',
      { nativeEvent: { actionName: 'increment' } },
    );
    const second = existing.photos[1]!;
    expect(capture()).toHaveTextContent(formatMealPhotoTime(second)!);
    expect(capture()).toHaveTextContent(/사진 등록 시각.*UTC\+00:00/u);
    expect(mealPhotoStampRequest(second)?.text).toMatch(/^10:00\n/u);
    expect(screen.queryByTestId('diet-meal-photo-capture-time')).toBeNull();
    await act(() => accept?.());
    expect(
      (await fixture.repository.readMeal(mealId))?.photos.map(
        photo => photo.id,
      ),
    ).toEqual(photos.map(photo => photo.id));
    await fireEvent.press(screen.getByTestId('diet-meal-remove-photo'));
    const confirm = alert.mock.calls
      .at(-1)?.[2]
      ?.find(button => button.style === 'destructive')?.onPress;
    await act(() => confirm?.());
    await waitFor(async () => {
      expect(
        (await fixture.repository.readMeal(mealId))?.photos.map(
          photo => photo.id,
        ),
      ).toEqual([first.id]);
    });
    expect(fixture.actions.onHome).not.toHaveBeenCalled();
  } finally {
    await view.unmount();
    alert.mockRestore();
    fixture.close();
  }
});
