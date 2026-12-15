import { act, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import { mealIdsFor } from '../dietRegistration';
import { localDateKey } from '../dietSession';
import { MealDetailRoute } from '../MealDetailRoute';
import { mealPhotoNative } from '../mealPhotoNative';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';
import { preparedPhoto } from '../testSupport/dietTestSupport';

/**
 * #3412: the meal detail title as VoiceOver hears and reaches it. The spoken year
 * compares the meal's own local year with today, and a shown meal that disappears
 * moves focus to the "not found" title again. Synthetic meals only.
 */
jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: jest.fn(),
}));
jest.mock('../dietSession', () => ({
  ...jest.requireActual('../dietSession'),
  localDateKey: jest.fn(() => '2026-12-07'),
}));
jest.mock('../mealPhotoNative', () => ({
  ...jest.requireActual('../mealPhotoNative'),
  mealPhotoNative: jest.fn(),
}));

let fixture: Awaited<ReturnType<typeof dietScreenFixture>>;
let focus: jest.SpyInstance;

beforeEach(async () => {
  fixture = await dietScreenFixture('2026-12-07');
  jest.mocked(mealPhotoNative).mockReturnValue(fixture.native);
  jest.mocked(localDateKey).mockReturnValue('2026-12-07');
  focus = jest
    .spyOn(AccessibilityInfo, 'sendAccessibilityEvent')
    .mockImplementation(() => {});
});

afterEach(() => {
  fixture.close();
  focus.mockRestore();
});

async function openSavedMeal(capturedAt: string) {
  const photo = preparedPhoto('b', capturedAt);
  fixture.store(photo.id);
  const drafts = [{ key: photo.id, photos: [photo] }];
  await fixture.repository.saveDrafts(
    drafts,
    mealIdsFor(drafts),
    '2026-12-07T05:00:00.000Z',
  );
  const mealId = `meal-${photo.id}`;
  fixture.session.update({ openMealId: mealId });
  await render(
    <DietProviders repository={fixture.repository} session={fixture.session}>
      <MealDetailRoute actions={fixture.actions} />
    </DietProviders>,
  );
  await screen.findByTestId('diet-meal-photos');
  return mealId;
}

test.each([
  // 16:00 UTC on 31 Dec 2025 is 1 January 01:00 at +09:00: this year, no year spoken.
  ['2025-12-31T16:00:00.000Z', /^식사, 1월 1일 \S+ 1:00$/],
  // A meal from last year names its year even though its own day is not today.
  ['2025-12-07T03:34:10.000Z', /^식사, 2025년 12월 7일 \S+ 12:34$/],
])(
  'the spoken title of a meal at %s compares its local year with today',
  async (capturedAt, label) => {
    jest.mocked(localDateKey).mockReturnValue('2026-01-02');
    await openSavedMeal(capturedAt);
    expect(screen.getByTestId('diet-meal-title')).toHaveAccessibleName(label);
  },
);

test('a shown meal deleted elsewhere moves VoiceOver to the "not found" title again', async () => {
  const mealId = await openSavedMeal('2026-12-07T03:34:10.000Z');
  expect(focus).toHaveBeenCalledTimes(1);
  await act(async () => {
    await fixture.repository.deleteMeal(mealId, '2026-12-07T06:00:00.000Z');
    fixture.session.changed();
  });
  expect(await screen.findByText('이 식사를 찾을 수 없어요.')).toBeVisible();
  expect(focus).toHaveBeenCalledTimes(2);
  expect(focus.mock.lastCall?.[0]).toMatchObject({
    props: expect.objectContaining({ testID: 'diet-meal-title' }),
  });
});
