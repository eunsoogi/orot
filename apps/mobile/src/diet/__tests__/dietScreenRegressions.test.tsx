import '../../../test-support/mocks/navigationLeaveRegistration';
import '../testSupport/mockMealPhotoNative';
import '../testSupport/mockMealPrompts';
import '../testSupport/mockMealSessionDate';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { DietHomeScreen } from '../testSupport/dietHomeScreen';
import { mealIdsFor } from '../dietRegistration';
import { MealDetailRoute } from '../MealDetailRoute';
import { mealPhotoNative } from '../mealPhotoNative';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';
import { preparedPhoto, storedResult } from '../testSupport/dietTestSupport';

// Regressions found by functional QA of the diet tab; synthetic data only.

let fixture: Awaited<ReturnType<typeof dietScreenFixture>>;

beforeEach(async () => {
  fixture = await dietScreenFixture('2026-12-07');
  jest.mocked(mealPhotoNative).mockReturnValue(fixture.native);
});

afterEach(() => {
  fixture.close();
  jest.useRealTimers();
});

function screenFor(route: 'home' | 'detail') {
  return render(
    <DietProviders repository={fixture.repository} session={fixture.session}>
      {route === 'home' ? (
        <DietHomeScreen actions={fixture.actions} />
      ) : (
        <MealDetailRoute actions={fixture.actions} />
      )}
    </DietProviders>,
  );
}

async function saveMeal(...digits: string[]) {
  const photos = digits.map((digit, index) =>
    preparedPhoto(digit, `2026-12-07T03:0${index}:00.000Z`),
  );
  photos.forEach(photo => fixture.store(photo.id));
  const drafts = [{ key: photos[0]!.id, photos }];
  await fixture.repository.saveDrafts(
    drafts,
    mealIdsFor(drafts),
    '2026-12-07T04:00:00.000Z',
  );
  return `meal-${photos[0]!.id}`;
}

test('the home album opens the picker without a limit', async () => {
  await screenFor('home');
  await screen.findByTestId('diet-empty');
  await fireEvent.press(screen.getByTestId('diet-add'));
  await waitFor(() =>
    expect(fixture.native.pickPhotos).toHaveBeenCalledWith(expect.any(String)),
  );
});

test('leaving the home screen preserves a completed deletion and permits photo registration again', async () => {
  const mealId = await saveMeal('2');
  const home = await screenFor('home');
  await screen.findByText('점심');
  await act(async () => {
    await fixture.repository.deleteMeal(mealId, '2026-12-07T05:00:00.000Z');
    fixture.session.changed({
      deletionNotice: {
        date: fixture.session.getState().date,
        selectionEnded: false,
      },
    });
  });
  // Opening another screen or tab unmounts the home after the final deletion.
  await home.unmount();
  expect(await fixture.repository.readMeal(mealId)).toBeNull();
  expect(fixture.files.size).toBe(0);
  // The deleted photo no longer blocks registering the same photo again.
  const again = await fixture.repository.withoutRegistered([
    preparedPhoto('2'),
  ]);
  expect(again.registered).toBe(0);
});

test('a notice from saving one photo reaches the meal detail', async () => {
  fixture.enqueue([
    storedResult('3', '2026-12-07T12:15:00'),
    { status: 'failed', reason: 'too_large' },
  ]);
  const home = await screenFor('home');
  await screen.findByTestId('diet-empty');
  await fireEvent.press(screen.getByTestId('diet-add'));
  await waitFor(() =>
    expect(fixture.actions.push).toHaveBeenCalledWith('diet-meal'),
  );
  await home.unmount();
  await screenFor('detail');
  expect(
    await screen.findByText(
      '고른 순서로 2번째 사진은 등록하지 못했어요.\n20MB가 넘는 사진은 등록할 수 없어요.',
    ),
  ).toBeVisible();
  expect(fixture.session.getState().mealNotice).toBeNull();
});

test.each([6, 30, 100])(
  'the detail adds album photos past five, up to %i, and keeps their order',
  async count => {
    const mealId = await saveMeal('4', '5', '6', '7');
    const before = (await fixture.repository.readMeal(mealId))!.photos;
    fixture.session.update({ openMealId: mealId });
    await screenFor('detail');
    await screen.findByTestId('diet-meal-photos');
    const picked = Array.from(
      { length: count - before.length },
      (_, index) => ({
        ...storedResult('f', '2026-12-07T12:20:00'),
        contentHash: `sha256:${String(index).padStart(64, '0')}`,
      }),
    );
    fixture.enqueue(picked);
    await fireEvent.press(screen.getByTestId('diet-meal-add-photo'));
    await waitFor(async () =>
      expect(
        (await fixture.repository.readMeal(mealId))!.photos.map(({ id }) => id),
      ).toEqual([...before, ...picked].map(({ id }) => id)),
    );
    expect(screen.getByTestId('diet-meal-add-photo')).toBeVisible();
  },
);

test('a failed photo save keeps its error over the left-out notice', async () => {
  const mealId = await saveMeal('4', '5', '6', '7');
  fixture.session.update({ openMealId: mealId });
  await screenFor('detail');
  await screen.findByTestId('diet-meal-photos');
  // Another write adds the same photo to the meal while the picker is open.
  jest.spyOn(fixture.native, 'pickPhotos').mockImplementationOnce(async () => {
    const concurrent = preparedPhoto('8', '2026-12-07T03:04:00.000Z');
    fixture.store(concurrent.id);
    await fixture.repository.addPhotos(mealId, [concurrent]);
    const picked = storedResult('8', '2026-12-07T12:20:00');
    fixture.store(picked.id);
    return [picked, { status: 'failed', reason: 'too_large' }];
  });
  await fireEvent.press(screen.getByTestId('diet-meal-add-photo'));
  expect(await screen.findByText('이미 등록한 사진이에요')).toBeVisible();
  expect(
    screen.queryByText('20MB가 넘는 사진은 등록할 수 없어요.', {
      exact: false,
    }),
  ).toBeNull();
  expect((await fixture.repository.readMeal(mealId))!.photos).toHaveLength(5);
});
