import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { useState } from 'react';
import { AccessibilityInfo, View } from 'react-native';
import { openLinkedMeal, useOpenMealDetail } from '../dietMealNavigation';
import { mealIdsFor } from '../dietRegistration';
import type { DietRouteActions } from '../dietRouteActions';
import { MealDetailRoute } from '../MealDetailRoute';
import { mealPhotoNative } from '../mealPhotoNative';
import { withMealPhotoStamps } from '../stampedDietRepository';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';
import { preparedPhoto, storedResult } from '../testSupport/dietTestSupport';

/**
 * #3318: "등록한 식사 보기" from meal B opens meal A as a link, moves VoiceOver to A's
 * title, and Back returns to meal B. Like the native stack, screens below the top stay
 * mounted and hidden. Real save path and migrations; synthetic ids and hashes only.
 */
jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: jest.fn(),
}));
jest.mock('../dietPrompts', () => ({
  chooseAddPhotoSource: jest.fn(async () => 'album'),
  askForAnotherShot: jest.fn(async () => false),
  explainCameraDenied: jest.fn(async () => false),
  confirmMealDeletion: jest.fn(async () => true),
  askToRetrySave: jest.fn(async () => false),
}));
jest.mock('../mealPhotoNative', () => ({
  ...jest.requireActual('../mealPhotoNative'),
  mealPhotoNative: jest.fn(),
}));

let fixture: Awaited<ReturnType<typeof dietScreenFixture>>;

beforeEach(async () => {
  jest.clearAllMocks();
  fixture = await dietScreenFixture('2026-12-07');
  jest.mocked(mealPhotoNative).mockReturnValue(fixture.native);
});

afterEach(() => {
  fixture.close();
  jest.mocked(AccessibilityInfo.sendAccessibilityEvent).mockRestore?.();
  jest.mocked(AccessibilityInfo.announceForAccessibility).mockRestore?.();
});

async function saveMeal(digit: string, capturedAt: string) {
  const photo = preparedPhoto(digit, capturedAt);
  fixture.store(photo.id);
  const drafts = [{ key: photo.id, photos: [photo] }];
  const saved = await fixture.repository.saveDrafts(
    drafts,
    mealIdsFor(drafts),
    '2026-12-07T06:00:00.000Z',
  );
  if (saved.status !== 'saved') throw new Error('setup save failed');
  return { mealId: saved.mealIds[0]!, photo };
}

let goBack: () => Promise<boolean> = async () => false;

/** Meal detail screens on a stack; only the top one is shown. */
function MealStack() {
  const [depth, setDepth] = useState(1);
  const actions: DietRouteActions = {
    push: () => {
      setDepth(value => value + 1);
      return null;
    },
    replace: () => null,
    onBack: async () => {
      setDepth(value => value - 1);
      return true;
    },
    onHome: async () => {
      setDepth(1);
      return true;
    },
  };
  goBack = actions.onBack;
  return Array.from({ length: depth }, (_, index) => (
    <View
      key={index}
      style={index < depth - 1 ? { display: 'none' } : null}
      testID={`stack-${index}`}
    >
      <MealDetailRoute actions={actions} />
    </View>
  ));
}

test('the meal link opens the other meal as a link, focuses its title, and Back returns', async () => {
  const focus = jest
    .spyOn(AccessibilityInfo, 'sendAccessibilityEvent')
    .mockImplementation(() => {});
  const a = await saveMeal('a', '2026-12-07T00:10:00.000Z');
  const b = await saveMeal('b', '2026-12-07T03:10:00.000Z');
  fixture.files.delete(a.photo.id);
  const again = storedResult('a', '2026-12-07T09:10:00');
  fixture.enqueue([again]);
  fixture.session.update({ openMealId: b.mealId });
  await render(
    <DietProviders
      repository={withMealPhotoStamps(fixture.repository, fixture.native)}
      session={fixture.session}
    >
      <MealStack />
    </DietProviders>,
  );
  const first = within(screen.getByTestId('stack-0'));
  await first.findByTestId(`diet-meal-photo-${b.photo.id}-display`);
  expect(focus).toHaveBeenCalledTimes(1);
  if (!first.queryByTestId('diet-meal-add-photo')) {
  }
  await fireEvent.press(first.getByTestId('diet-meal-add-photo'));

  const link = await first.findByTestId('diet-notice-open-existing');
  expect(link).toHaveProp('accessibilityRole', 'link');
  expect(link).toHaveAccessibleName('등록한 식사 보기');

  await fireEvent.press(link);
  const second = within(screen.getByTestId('stack-1'));
  expect(
    await second.findByTestId(`diet-meal-photo-${again.id}-display`),
  ).toBeVisible();
  // VoiceOver moves to the title of meal A once it has loaded.
  expect(focus).toHaveBeenCalledTimes(2);
  expect(focus).toHaveBeenLastCalledWith(expect.anything(), 'focus');
  // The focused element is the title (accessibility role header) of meal A.
  expect(focus.mock.lastCall?.[0]).toMatchObject({
    props: expect.objectContaining({ testID: 'diet-meal-title' }),
  });
  expect(
    screen.getByTestId('stack-0', { includeHiddenElements: true }),
  ).not.toBeVisible();

  await act(() => goBack());
  // Back shows meal B again, as it was, with its notice cleared.
  expect(screen.queryByTestId('stack-1')).toBeNull();
  expect(
    within(screen.getByTestId('stack-0')).getByTestId(
      `diet-meal-photo-${b.photo.id}-display`,
    ),
  ).toBeVisible();
  expect(screen.queryByTestId('diet-notice')).toBeNull();
});

test('a link to the meal right below goes back instead of stacking it again', async () => {
  const a = await saveMeal('a', '2026-12-07T00:10:00.000Z');
  const b = await saveMeal('b', '2026-12-07T03:10:00.000Z');
  // A photo lost from its file goes back to its meal, which the notice then links.
  fixture.files.delete(a.photo.id);
  const againA = storedResult('a', '2026-12-07T09:10:00');
  fixture.enqueue([againA]);
  fixture.session.update({ openMealId: b.mealId });
  await render(
    <DietProviders
      repository={withMealPhotoStamps(fixture.repository, fixture.native)}
      session={fixture.session}
    >
      <MealStack />
    </DietProviders>,
  );
  const first = within(screen.getByTestId('stack-0'));
  await first.findByTestId(`diet-meal-photo-${b.photo.id}-display`);
  if (!first.queryByTestId('diet-meal-add-photo')) {
  }
  await fireEvent.press(first.getByTestId('diet-meal-add-photo'));
  await fireEvent.press(await first.findByTestId('diet-notice-open-existing'));
  const second = within(screen.getByTestId('stack-1'));
  await second.findByTestId(`diet-meal-photo-${againA.id}-display`);

  // Meal A links back to meal B, which is the screen right below it.
  fixture.files.delete(b.photo.id);
  const againB = storedResult('b', '2026-12-07T09:20:00');
  fixture.enqueue([againB]);
  if (!second.queryByTestId('diet-meal-add-photo')) {
  }
  await fireEvent.press(second.getByTestId('diet-meal-add-photo'));
  await fireEvent.press(await second.findByTestId('diet-notice-open-existing'));
  expect(screen.queryByTestId('stack-1')).toBeNull();
  expect(
    await within(screen.getByTestId('stack-0')).findByTestId(
      `diet-meal-photo-${againB.id}-display`,
    ),
  ).toBeVisible();
  expect(fixture.session.getState().openMealId).toBe(b.mealId);
});

test('a closed detail leaves the open list, so a link to the meal below it goes back', async () => {
  const { session } = fixture;
  function OpenDetail({ mealId }: { readonly mealId: string }) {
    useOpenMealDetail(session, mealId);
    return null;
  }
  const view = await render(
    <>
      <OpenDetail mealId="meal-a" />
      <OpenDetail mealId="meal-b" />
      <OpenDetail mealId="meal-c" />
    </>,
  );
  // Back from C to B: C unmounts and must leave the list.
  await view.rerender(
    <>
      <OpenDetail mealId="meal-a" />
      <OpenDetail mealId="meal-b" />
    </>,
  );
  const actions = {
    push: jest.fn<null, [string]>(() => null),
    onBack: jest.fn(async () => true),
  };
  openLinkedMeal(session, actions, 'meal-a');
  expect(actions.onBack).toHaveBeenCalledTimes(1);
  expect(actions.push).not.toHaveBeenCalled();
  expect(session.getState().openMealId).toBe('meal-a');
  await view.unmount();
});
