import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AccessibilityInfo, Alert, View } from 'react-native';
import { DietHomeRoute } from '../DietHomeRoute';
import { mealIdsFor } from '../dietRegistration';
import { MealDetailRoute } from '../MealDetailRoute';
import { mealPhotoNative } from '../mealPhotoNative';
import { suggestMealDrafts } from '../mealRegistration';
import { MealReviewRoute } from '../MealReviewRoute';
import { withMealPhotoStamps } from '../stampedDietRepository';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';
import { preparedPhoto, storedResult } from '../testSupport/dietTestSupport';

jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: jest.fn(),
}));
jest.mock('../dietPrompts', () => ({
  ...jest.requireActual('../dietPrompts'),
  chooseAddPhotoSource: jest.fn(async () => 'album'),
}));
jest.mock('../dietSession', () => ({
  ...jest.requireActual('../dietSession'),
  localDateKey: () => '2026-12-07',
}));
jest.mock('../mealPhotoNative', () => ({
  ...jest.requireActual('../mealPhotoNative'),
  mealPhotoNative: jest.fn(),
}));

/** SPEC 3.1.1, DESIGN_SPEC 7.2 (AC-1a, AC-1d; QA DEV-1A/1B/2/4). Synthetic photos only. */
const message =
  '식사는 저장했어요. 저장 공간이 부족해 사진 시각 표시는 나중에 다시 준비할게요.';
const tooLarge = '20MB가 넘는 사진은 등록할 수 없어요.';
let fixture: Awaited<ReturnType<typeof dietScreenFixture>>;
let announce: jest.SpyInstance;

beforeEach(async () => {
  fixture = await dietScreenFixture();
  jest.mocked(mealPhotoNative).mockReturnValue(fixture.native);
  announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
  announce.mockClear();
  // The save confirmation (#3251) is accepted at once so the review returns home.
  jest
    .spyOn(Alert, 'alert')
    .mockImplementation((_title, _message, buttons) =>
      buttons?.[0]?.onPress?.(),
    );
  storageFull();
});

afterEach(() => {
  fixture.close();
  jest.restoreAllMocks();
});

function storageFull() {
  jest
    .mocked(fixture.native.ensureStampedPhotos)
    .mockImplementation(async requests =>
      Object.fromEntries(
        requests.map(({ id }) => [
          id,
          { status: 'failed' as const, reason: 'storage_full' as const },
        ]),
      ),
    );
}

function photos(count: number) {
  const list = Array.from({ length: count }, (_, index) =>
    preparedPhoto(String(index), `2026-12-07T0${index * 2}:00:00.000Z`),
  );
  fixture.store(...list.map(photo => photo.id));
  return list;
}

function startReview() {
  fixture.session.update({
    review: {
      drafts: suggestMealDrafts(photos(3)),
      registered: 0,
      failures: [],
    },
  });
}

test('the home kept under 등록 확인 shows the notice once after going back, and nowhere else', async () => {
  const repository = withMealPhotoStamps(fixture.repository, fixture.native);
  startReview();
  // Both screens stay mounted, as in the native route stack.
  const stack = await render(
    <DietProviders repository={repository} session={fixture.session}>
      <View>
        <DietHomeRoute actions={fixture.actions} />
        <MealReviewRoute actions={fixture.actions} />
      </View>
    </DietProviders>,
  );
  fixture.actions.onBack.mockImplementation(async () => {
    // Nothing is shown or announced while the review is still on top.
    expect(screen.queryByText(message)).toBeNull();
    expect(announce).not.toHaveBeenCalled();
    return true;
  });
  await fireEvent.press(screen.getByTestId('diet-review-save'));
  expect(await screen.findByText(message)).toBeVisible();
  expect(fixture.actions.onBack).toHaveBeenCalledTimes(1);
  expect(screen.getAllByTestId('diet-notice')).toHaveLength(1);
  expect(announce).toHaveBeenCalledTimes(1);
  expect(announce).toHaveBeenCalledWith(message);
  expect(fixture.session.getState().homeNotice).toBeNull();
  const day = await repository.loadDay('2026-12-07', {
    from: '2026-12-07',
    to: '2026-12-07',
  });
  expect(day.meals).toHaveLength(3);

  // Another date drops it; an unrelated meal detail never sees it.
  await act(async () =>
    fixture.session.update({ openMealId: day.meals[0]!.meal.id }),
  );
  await stack.rerender(
    <DietProviders repository={repository} session={fixture.session}>
      <View>
        <DietHomeRoute actions={fixture.actions} />
        <MealDetailRoute actions={fixture.actions} />
      </View>
    </DietProviders>,
  );
  await screen.findByTestId('diet-meal-photos');
  expect(screen.getAllByText(message)).toHaveLength(1);
  await act(async () => fixture.session.update({ date: '2026-12-08' }));
  await waitFor(() => expect(screen.queryByText(message)).toBeNull());
  expect(announce).toHaveBeenCalledTimes(1);
});

test('a single save from the home carries one combined notice into the detail', async () => {
  const repository = withMealPhotoStamps(fixture.repository, fixture.native);
  fixture.enqueue([
    storedResult('3', '2026-12-07T12:15:00'),
    { status: 'failed', reason: 'too_large' },
  ]);
  const home = await render(
    <DietProviders repository={repository} session={fixture.session}>
      <DietHomeRoute actions={fixture.actions} />
    </DietProviders>,
  );
  await screen.findByTestId('diet-empty');
  await fireEvent.press(screen.getByTestId('diet-add'));
  await waitFor(() =>
    expect(fixture.actions.push).toHaveBeenCalledWith('diet-meal'),
  );
  expect(screen.queryByText(message)).toBeNull();
  await home.unmount();
  await render(
    <DietProviders repository={repository} session={fixture.session}>
      <MealDetailRoute actions={fixture.actions} />
    </DietProviders>,
  );
  expect(await screen.findByText(`${tooLarge}\n${message}`)).toBeVisible();
  expect(screen.getAllByTestId('diet-notice')).toHaveLength(1);
  expect(announce).toHaveBeenCalledTimes(1);
  expect(announce).toHaveBeenCalledWith(message);
});

test('the detail merges its own left-out and full-device notices, and an edit clears both', async () => {
  const repository = withMealPhotoStamps(fixture.repository, fixture.native);
  const [first] = photos(1);
  const drafts = [{ key: first!.id, photos: [first!] }];
  await fixture.repository.saveDrafts(
    drafts,
    mealIdsFor(drafts),
    '2026-12-07T05:00:00.000Z',
  );
  fixture.session.update({ openMealId: `meal-${first!.id}` });
  fixture.enqueue([
    storedResult('7', '2026-12-07T12:20:00'),
    { status: 'failed', reason: 'too_large' },
  ]);
  await render(
    <DietProviders repository={repository} session={fixture.session}>
      <MealDetailRoute actions={fixture.actions} />
    </DietProviders>,
  );
  await screen.findByTestId('diet-meal-photos');
  await fireEvent.press(screen.getByTestId('diet-meal-add-photo'));
  expect(await screen.findByText(`${tooLarge}\n${message}`)).toBeVisible();
  expect(screen.getAllByTestId('diet-notice')).toHaveLength(1);
  expect(announce).toHaveBeenCalledTimes(1);
  jest
    .mocked(Alert.alert)
    .mockImplementationOnce((_title, _message, buttons) =>
      buttons?.find(button => button.style === 'destructive')?.onPress?.(),
    );
  await fireEvent.press(screen.getByTestId('diet-meal-remove-photo'));
  await waitFor(() => expect(screen.queryByTestId('diet-notice')).toBeNull());
});

test('stamping that never ends does not hold 등록 확인 after the meals are saved', async () => {
  const repository = withMealPhotoStamps(
    fixture.repository,
    fixture.native,
    20,
  );
  jest
    .mocked(fixture.native.ensureStampedPhotos)
    .mockReturnValue(new Promise(() => undefined));
  startReview();
  await render(
    <DietProviders repository={repository} session={fixture.session}>
      <MealReviewRoute actions={fixture.actions} />
    </DietProviders>,
  );
  await fireEvent.press(screen.getByTestId('diet-review-save'));
  await waitFor(() => expect(fixture.actions.onBack).toHaveBeenCalled());
  expect(Alert.alert).toHaveBeenCalledTimes(1);
  expect(fixture.session.getState().homeNotice).toBeNull();
  const day = await repository.loadDay('2026-12-07', {
    from: '2026-12-07',
    to: '2026-12-07',
  });
  expect(day.meals).toHaveLength(3);
});
