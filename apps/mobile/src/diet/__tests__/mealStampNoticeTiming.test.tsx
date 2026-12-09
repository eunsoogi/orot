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
import { takeStampNotice } from '../mealStampNotice';
import { withMealPhotoStamps } from '../stampedDietRepository';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';
import { preparedPhoto } from '../testSupport/dietTestSupport';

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

/**
 * When the full-device stamping notice shows (SPEC 3.1.1, DESIGN_SPEC 7.2): not under an open
 * alert, only for its own meal, and on the detail only once the meal has loaded. Synthetic
 * photos only.
 */
const message =
  '식사는 저장했어요. 저장 공간이 부족해 사진 시각 표시는 나중에 다시 준비할게요.';
let fixture: Awaited<ReturnType<typeof dietScreenFixture>>;
let announce: jest.SpyInstance;

beforeEach(async () => {
  fixture = await dietScreenFixture();
  jest.mocked(mealPhotoNative).mockReturnValue(fixture.native);
  announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
  announce.mockClear();
  jest.spyOn(Alert, 'alert');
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

afterEach(() => {
  fixture.close();
  jest.restoreAllMocks();
});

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

test('while the save confirmation is open nothing is shown or announced', async () => {
  const repository = withMealPhotoStamps(fixture.repository, fixture.native);
  let accept: (() => void) | undefined;
  jest.mocked(Alert.alert).mockImplementation((_title, _message, buttons) => {
    accept = () => buttons?.[0]?.onPress?.();
  });
  startReview();
  await render(
    <DietProviders repository={repository} session={fixture.session}>
      <View>
        <DietHomeRoute actions={fixture.actions} />
        <MealReviewRoute actions={fixture.actions} />
      </View>
    </DietProviders>,
  );
  await fireEvent.press(screen.getByTestId('diet-review-save'));
  await waitFor(() => expect(accept).toBeDefined());
  await act(async () => new Promise(resolve => setTimeout(resolve, 50)));
  expect(screen.queryByText(message)).toBeNull();
  expect(screen.queryByTestId('diet-notice')).toBeNull();
  expect(announce).not.toHaveBeenCalled();
  await act(async () => accept!());
  expect(await screen.findByText(message)).toBeVisible();
  expect(announce).toHaveBeenCalledTimes(1);
});

test('the full-device notice is taken only by the meal whose save put stamping off', async () => {
  const repository = withMealPhotoStamps(fixture.repository, fixture.native);
  const [first] = photos(1);
  const drafts = [{ key: first!.id, photos: [first!] }];
  await repository.saveDrafts(
    drafts,
    mealIdsFor(drafts),
    '2026-12-07T05:00:00.000Z',
  );
  const mealId = `meal-${first!.id}`;
  expect(takeStampNotice(repository, 'meal-unrelated')).toBeNull();
  expect(takeStampNotice(repository, mealId)).toBe(message);
  expect(takeStampNotice(repository, mealId)).toBeNull();
});

test('a carried notice waits for the meal to load and is announced once', async () => {
  const [first] = photos(1);
  const drafts = [{ key: first!.id, photos: [first!] }];
  await fixture.repository.saveDrafts(
    drafts,
    mealIdsFor(drafts),
    '2026-12-07T05:00:00.000Z',
  );
  const mealId = `meal-${first!.id}`;
  const read = fixture.repository.readMeal.bind(fixture.repository);
  let release: () => void = () => undefined;
  const loaded = new Promise<void>(resolve => {
    release = resolve;
  });
  jest.spyOn(fixture.repository, 'readMeal').mockImplementation(async id => {
    await loaded;
    return read(id);
  });
  fixture.session.update({ openMealId: mealId, mealNotice: message });
  await render(
    <DietProviders repository={fixture.repository} session={fixture.session}>
      <MealDetailRoute actions={fixture.actions} />
    </DietProviders>,
  );
  expect(screen.getByTestId('diet-meal-loading')).toBeTruthy();
  expect(announce).not.toHaveBeenCalled();
  await act(async () => release());
  expect(await screen.findByText(message)).toBeVisible();
  expect(announce).toHaveBeenCalledTimes(1);
  expect(announce).toHaveBeenCalledWith(message);
  expect(fixture.session.getState().mealNotice).toBeNull();
});
