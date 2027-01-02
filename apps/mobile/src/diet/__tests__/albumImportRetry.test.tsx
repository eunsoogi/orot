import '../../../test-support/mocks/navigationLeaveRegistration';
import '../testSupport/mockMealPhotoNative';
import '../testSupport/mockAlbumSelection';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import {
  mealPhotoNative,
  type MealPhotoImportResult,
} from '../mealPhotoNative';
import type { ReactNode } from 'react';
import { deferred } from '../../../test-support/deferred';
import { installDisplayTransitions } from '../../../test-support/displayTransitions';
import { MealDetailRoute } from '../MealDetailRoute';
import { MealReviewRoute } from '../MealReviewRoute';
import { saveExportMeal } from '../testSupport/dietExportSupport';
import { DietHomeScreen } from '../testSupport/dietHomeScreen';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';
import { storedResult } from '../testSupport/dietTestSupport';

const transitions = installDisplayTransitions();

let fixture: Awaited<ReturnType<typeof dietScreenFixture>>;

beforeEach(async () => {
  fixture = await dietScreenFixture('2026-12-07');
  jest.mocked(mealPhotoNative).mockReturnValue(fixture.native);
});

afterEach(() => fixture.close());
const wrap = (child: ReactNode) => (
  <DietProviders repository={fixture.repository} session={fixture.session}>
    {child}
  </DietProviders>
);
const dayPhotos = async () =>
  (
    await fixture.repository.loadDay('2026-12-07', {
      from: '2026-12-07',
      to: '2026-12-07',
    })
  ).meals.flatMap(meal => meal.photos);
const failed: MealPhotoImportResult = {
  status: 'failed',
  reason: 'read_failed',
  retryId: 'synthetic-failed-3',
  position: 3,
};
const retryArguments = [[failed.retryId], expect.any(String)] as const;
function selection() {
  const stored = ['a', 'b', 'd', 'e'].map(digit => storedResult(digit));
  const retried = storedResult('c');
  fixture.enqueue([stored[0]!, stored[1]!, failed, stored[2]!, stored[3]!]);
  const retryPickedPhotos = jest.fn(
    async (): Promise<MealPhotoImportResult[]> => {
      fixture.store(retried.id);
      return [retried];
    },
  );
  const releasePickedPhotos = jest.fn(async () => undefined);
  Object.assign(fixture.native, { retryPickedPhotos, releasePickedPhotos });
  return { retryPickedPhotos, releasePickedPhotos, retried, stored };
}

test('home album selection retries the third photo in its registration review', async () => {
  const { retryPickedPhotos } = selection();
  const rendered = await render(
    wrap(<DietHomeScreen actions={fixture.actions} />),
  );
  await fireEvent.press(await screen.findByTestId('diet-add'));
  await waitFor(() =>
    expect(fixture.actions.push).toHaveBeenCalledWith('diet-review'),
  );
  await rendered.rerender(wrap(<MealReviewRoute actions={fixture.actions} />));
  expect(
    await screen.findByText(/3번째 사진은 등록하지 못했어요/),
  ).toBeVisible();
  expect(screen.getByText(/사진을 받지 못했어요/)).toBeVisible();
  await fireEvent.press(await screen.findByTestId('diet-album-retry-3'));
  await waitFor(() =>
    expect(retryPickedPhotos).toHaveBeenCalledWith(...retryArguments),
  );
  await waitFor(() =>
    expect(screen.queryByTestId('diet-album-retry-3')).toBeNull(),
  );
  await fireEvent.press(screen.getByTestId('diet-review-save'));
  await waitFor(async () => {
    expect(await dayPhotos()).toHaveLength(5);
  });
  expect(fixture.native.pickPhotos).toHaveBeenCalledTimes(1);
});

test('meal detail retries only the failed third photo without another picker', async () => {
  const meal = await saveExportMeal(fixture, '2026-12-07T03:00:00.000Z', 1);
  fixture.session.update({ openMealId: meal.mealId });
  const { retryPickedPhotos, stored } = selection();
  retryPickedPhotos.mockResolvedValueOnce([failed]);
  await render(wrap(<MealDetailRoute actions={fixture.actions} />));
  await fireEvent.press(await screen.findByTestId('diet-meal-add-photo'));
  expect(
    await screen.findByText(/3번째 사진은 등록하지 못했어요/),
  ).toBeVisible();
  await transitions(() => {
    expect(screen.getByTestId('diet-album-retry-3')).toBeVisible();
    expect(retryPickedPhotos).not.toHaveBeenCalled();
  });
  await fireEvent.press(await screen.findByTestId('diet-album-retry-3'));
  await waitFor(() =>
    expect(retryPickedPhotos).toHaveBeenCalledWith(...retryArguments),
  );
  await waitFor(() =>
    expect(screen.getByTestId('diet-album-retry-3')).toBeEnabled(),
  );
  const afterFailure = await fixture.repository.readMeal(meal.mealId);
  expect(afterFailure?.photos.map(photo => photo.id)).toEqual([
    meal.photoIds[0],
    ...stored.map(photo => photo.id),
  ]);
  expect(screen.getByText(/사진을 받지 못했어요/)).toBeVisible();
  await fireEvent.press(screen.getByTestId('diet-album-retry-all'));
  await waitFor(() => expect(retryPickedPhotos).toHaveBeenCalledTimes(2));
  await waitFor(async () => {
    expect(await dayPhotos()).toHaveLength(6);
  });
  expect(fixture.native.pickPhotos).toHaveBeenCalledTimes(1);
});

test('a real home date exit releases unread originals and retires the action', async () => {
  const { releasePickedPhotos } = selection();
  // Only an unread original: Home owns it until its actual selected date changes.
  jest
    .mocked(fixture.native.pickPhotos)
    .mockResolvedValueOnce([{ ...failed, position: 1 }]);
  await render(wrap(<DietHomeScreen actions={fixture.actions} />));
  await fireEvent.press(await screen.findByTestId('diet-add'));
  expect(await screen.findByTestId('diet-album-retry-1')).toBeVisible();
  await act(async () => fixture.session.update({ date: '2026-12-06' }));
  await waitFor(() =>
    expect(releasePickedPhotos).toHaveBeenCalledWith(['synthetic-failed-3']),
  );
  expect(screen.queryByTestId('diet-album-retry-1')).toBeNull();
  expect(fixture.files.size).toBe(0);
});

test('the directly saved meal inherits its unread original; leaving keeps the saved photo', async () => {
  const first = storedResult('a');
  fixture.enqueue([first, { ...failed, position: 2 }]);
  const releasePickedPhotos = jest.fn(async () => undefined);
  Object.assign(fixture.native, {
    releasePickedPhotos,
    retryPickedPhotos: jest.fn(),
  });
  const rendered = await render(
    wrap(<DietHomeScreen actions={fixture.actions} />),
  );
  await fireEvent.press(await screen.findByTestId('diet-add'));
  await waitFor(() =>
    expect(fixture.actions.push).toHaveBeenCalledWith('diet-meal'),
  );
  const mealId = fixture.session.getState().openMealId!;
  await rendered.rerender(wrap(<MealDetailRoute actions={fixture.actions} />));
  expect(await screen.findByTestId('diet-album-retry-2')).toBeVisible();
  expect(releasePickedPhotos).not.toHaveBeenCalled();
  await rendered.unmount();
  expect(releasePickedPhotos).toHaveBeenCalledWith(['synthetic-failed-3']);
  expect(
    (await fixture.repository.readMeal(mealId))?.photos.map(photo => photo.id),
  ).toEqual([first.id]);
});

test('an unread original is not an unsupported image, including when both causes occur', async () => {
  const unread = { ...failed, position: 1 };
  const unsupported: MealPhotoImportResult = {
    status: 'failed',
    reason: 'unsupported',
    retryId: 'unsupported',
    position: 2,
  };
  fixture.enqueue([unread, unsupported]);
  Object.assign(fixture.native, {
    releasePickedPhotos: jest.fn(async () => undefined),
    retryPickedPhotos: jest.fn(),
  });
  await render(wrap(<DietHomeScreen actions={fixture.actions} />));
  await fireEvent.press(await screen.findByTestId('diet-add'));
  const read = await screen.findByTestId('diet-album-retry-1');
  const format = screen.getByTestId('diet-album-retry-2');
  expect(read).toBeVisible();
  expect(format).toBeVisible();
  expect(screen.getByText('사진을 받지 못했어요.')).toBeVisible();
  expect(screen.getByText(/JPEG|HEIC|PNG/)).toBeVisible();
});

test('a late retry cannot leave a file after the detail exits', async () => {
  const meal = await saveExportMeal(fixture, '2026-12-07T03:00:00.000Z', 1);
  fixture.session.update({ openMealId: meal.mealId });
  fixture.enqueue([{ ...failed, position: 1 }]);
  const pending = deferred<MealPhotoImportResult[]>();
  const retryPickedPhotos = jest.fn(() => pending.promise);
  const releasePickedPhotos = jest.fn(async () => undefined);
  Object.assign(fixture.native, { releasePickedPhotos, retryPickedPhotos });
  const view = await render(
    wrap(<MealDetailRoute actions={fixture.actions} />),
  );
  await fireEvent.press(await screen.findByTestId('diet-meal-add-photo'));
  await fireEvent.press(await screen.findByTestId('diet-album-retry-1'));
  await waitFor(() => expect(retryPickedPhotos).toHaveBeenCalledTimes(1));
  await view.unmount();
  expect(releasePickedPhotos).toHaveBeenCalledWith(['synthetic-failed-3']);
  const recovered = storedResult('c');
  fixture.store(recovered.id);
  await act(async () => pending.resolve([recovered]));
  await waitFor(() => expect(fixture.files.has(recovered.id)).toBe(false));
  expect(
    (await fixture.repository.readMeal(meal.mealId))?.photos.map(
      photo => photo.id,
    ),
  ).toEqual(meal.photoIds);
});

test('a refused review keeps the prepared photos while retrying its unread original', async () => {
  const { stored, retried, retryPickedPhotos } = selection();
  fixture.actions.push.mockReturnValueOnce(null);
  const view = await render(wrap(<DietHomeScreen actions={fixture.actions} />));
  await fireEvent.press(await screen.findByTestId('diet-add'));
  expect(await screen.findByTestId('diet-open-prepared-review')).toBeVisible();
  await fireEvent.press(screen.getByTestId('diet-album-retry-3'));
  await waitFor(() => expect(retryPickedPhotos).toHaveBeenCalledTimes(1));
  await waitFor(() =>
    expect(screen.queryByTestId('diet-album-retry-3')).toBeNull(),
  );
  expect([...fixture.files].sort()).toEqual(
    [...stored, retried].map(photo => photo.id).sort(),
  );
  await fireEvent.press(screen.getByTestId('diet-open-prepared-review'));
  await waitFor(() =>
    expect(
      fixture.session.getState().review?.drafts.flatMap(draft => draft.photos),
    ).toHaveLength(5),
  );
  await view.rerender(wrap(<MealReviewRoute actions={fixture.actions} />));
  expect(screen.queryByTestId('diet-album-retry-3')).toBeNull();
});
