import { installDisplayTransitions } from '../../../test-support/displayTransitions';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Alert } from 'react-native';
import { mealIdsFor } from '../dietRegistration';
import { formatMealTimestamp } from '../dietFormat';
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

const transitions = installDisplayTransitions();
test('the photo uses the saved meal stamp without a separate caption and a page change retires removal', async () => {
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
  const edited = {
    ...existing.meal,
    occurredAt: adjusted,
    utcOffsetMinutes: 540,
    timeSource: 'manual' as const,
  };
  await fixture.repository.updateMeal(edited);
  fixture.session.update({ openMealId: mealId });
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  const view = await render(
    <DietProviders repository={fixture.repository} session={fixture.session}>
      <MealDetailRoute actions={fixture.actions} />
    </DietProviders>,
  );
  try {
    const first = existing.photos[0]!;
    await screen.findByTestId('diet-meal-photo-pager');
    expect(screen.queryByTestId('diet-meal-photo-time-value')).toBeNull();
    expect(mealPhotoStampRequest(first, edited)?.text).toMatch(/^22:00\n/u);
    expect(screen.queryByTestId('diet-meal-photo-capture-time')).toBeNull();
    expect(screen.getByTestId('diet-meal-time-value')).toHaveTextContent(
      formatMealTimestamp(adjusted, edited.utcOffsetMinutes),
    );
    expect(screen.getByTestId('diet-meal-add-photo')).toHaveAccessibleName(
      '사진 추가',
    );
    const remove = screen.getByTestId('diet-meal-remove-photo');
    expect(remove).toHaveAccessibleName('이 사진 빼기');
    const pager = screen.getByTestId('diet-meal-photo-pager');
    const shownPhoto = screen.getByTestId('diet-meal-photo-open-' + first.id);
    await transitions(() => {
      expect(screen.getByTestId('diet-meal-photo-pager')).toBe(pager);
      expect(screen.getByTestId('diet-meal-photo-open-' + first.id)).toBe(
        shownPhoto,
      );
      expect(remove).toBeEnabled();
      expect(screen.getByTestId('diet-meal-time-value')).toHaveTextContent(
        formatMealTimestamp(adjusted, edited.utcOffsetMinutes),
      );
    });
    await fireEvent.press(remove);
    const accept = alert.mock.calls
      .at(-1)?.[2]
      ?.find(button => button.style === 'destructive')?.onPress;
    expect(accept).toBeDefined();
    await fireEvent(
      screen.getByTestId('diet-meal-photo-open-' + first.id),
      'accessibilityAction',
      {
        nativeEvent: { actionName: 'increment' },
      },
    );
    const second = existing.photos[1]!;
    expect(screen.queryByTestId('diet-meal-photo-time-value')).toBeNull();
    expect(mealPhotoStampRequest(second, edited)?.text).toMatch(/^22:00\n/u);
    expect((await fixture.repository.readMeal(mealId))?.photos).toEqual(
      existing.photos,
    );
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
