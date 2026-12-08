import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AccessibilityInfo, Alert, View } from 'react-native';
import { mealIdsFor } from '../dietRegistration';
import { MealReviewRoute } from '../MealReviewRoute';
import { MealStampStorageNotice } from '../MealStampStorageNotice';
import { suggestMealDrafts } from '../mealRegistration';
import { withMealPhotoStamps } from '../stampedDietRepository';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';
import { preparedPhoto } from '../testSupport/dietTestSupport';

jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: jest.fn(),
}));

/** SPEC 3.1.1, DESIGN_SPEC 7.2 (AC-1a, AC-1d). Synthetic photos only. */
const message =
  '식사는 저장했어요. 저장 공간이 부족해 사진 시각 표시는 나중에 다시 준비할게요.';
let fixture: Awaited<ReturnType<typeof dietScreenFixture>>;

beforeEach(async () => {
  fixture = await dietScreenFixture();
  jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
  // The save confirmation (#3251) is accepted at once so the review returns home.
  jest
    .spyOn(Alert, 'alert')
    .mockImplementation((_title, _message, buttons) =>
      buttons?.[0]?.onPress?.(),
    );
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
});

afterEach(() => fixture.close());

function photos(count: number) {
  const list = Array.from({ length: count }, (_, index) =>
    preparedPhoto(String(index), `2026-12-07T0${index * 2}:00:00.000Z`),
  );
  fixture.store(...list.map(photo => photo.id));
  return list;
}

test('등록 확인 saves every meal and keeps its drafts when stamping fails; the home tells once', async () => {
  const repository = withMealPhotoStamps(fixture.repository, fixture.native);
  fixture.session.update({
    review: {
      drafts: suggestMealDrafts(photos(3)),
      registered: 0,
      failures: [],
    },
  });
  const review = await render(
    <DietProviders repository={repository} session={fixture.session}>
      <MealReviewRoute actions={fixture.actions} />
    </DietProviders>,
  );
  await fireEvent.press(screen.getByTestId('diet-review-save'));
  await waitFor(() => expect(fixture.actions.onBack).toHaveBeenCalled());
  expect(Alert.alert).toHaveBeenCalledTimes(1);
  expect(jest.mocked(Alert.alert).mock.calls[0]![0]).toBe('식단을 저장했어요');
  expect(screen.queryByText('저장하지 못했어요.')).toBeNull();
  expect(screen.queryByText('기기 저장 공간이 부족해요.')).toBeNull();
  expect(screen.getByTestId('diet-review-draft-0')).toBeVisible();
  const day = await repository.loadDay('2026-12-07', {
    from: '2026-12-07',
    to: '2026-12-07',
  });
  expect(day.meals).toHaveLength(3);
  expect(fixture.native.discardPhotos).not.toHaveBeenCalled();
  await review.unmount();

  // The home that the save returns to shows the notice once; a later home shows nothing.
  const home = await render(
    <DietProviders repository={repository} session={fixture.session}>
      <View>
        <MealStampStorageNotice />
      </View>
    </DietProviders>,
  );
  expect(screen.getByText(message)).toBeVisible();
  expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledTimes(1);
  expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledWith(
    message,
  );
  // Moving to another date drops it.
  await home.rerender(
    <DietProviders repository={repository} session={fixture.session}>
      <View>
        <MealStampStorageNotice resetKey="2026-12-08" />
      </View>
    </DietProviders>,
  );
  expect(screen.queryByText(message)).toBeNull();
  await home.unmount();
  await render(
    <DietProviders repository={repository} session={fixture.session}>
      <View>
        <MealStampStorageNotice />
      </View>
    </DietProviders>,
  );
  expect(screen.queryByText(message)).toBeNull();
});

test('the detail shows the notice when its own "사진 추가" runs out of space', async () => {
  const repository = withMealPhotoStamps(fixture.repository, fixture.native);
  const [first, added] = photos(2);
  const drafts = [{ key: first!.id, photos: [first!] }];
  const saved = await fixture.repository.saveDrafts(
    drafts,
    mealIdsFor(drafts),
    '2026-12-07T05:00:00.000Z',
  );
  if (saved.status !== 'saved') throw new Error('not saved');
  await render(
    <DietProviders repository={repository} session={fixture.session}>
      <View>
        <MealStampStorageNotice live />
      </View>
    </DietProviders>,
  );
  expect(screen.queryByText(message)).toBeNull();
  await act(async () => {
    await repository.addPhotos(saved.mealIds[0]!, [added!]);
  });
  expect(screen.getByText(message)).toBeVisible();
  expect((await repository.readMeal(saved.mealIds[0]!))!.photos).toHaveLength(
    2,
  );
});
