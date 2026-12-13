import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { useState } from 'react';
import { AccessibilityInfo, View } from 'react-native';
import { NavigationRootLayoutContext } from '../../navigation/navigationRootLayout';
import {
  NavigationPrimaryActionContext,
  useNavigationPrimaryActionHost,
  type NavigationRouteAction,
} from '../../navigation/useNavigationPrimaryAction';
import { DietHomeRoute } from '../DietHomeRoute';
import { formatMealClock } from '../dietFormat';
import { mealIdsFor } from '../dietRegistration';
import { FakeStackScreen } from '../testSupport/fakeStackScreen';
import type { DietRouteActions } from '../dietRouteActions';
import { MealDetailRoute } from '../MealDetailRoute';
import { mealPhotoNative } from '../mealPhotoNative';
import { withMealPhotoStamps } from '../stampedDietRepository';
import { duo } from '../testSupport/dietDuoSupport';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';
import { preparedPhoto, storedResult } from '../testSupport/dietTestSupport';

/**
 * #3367: home → meal B → "등록한 식사 보기" → meal A, then deleting A. Like the native
 * stack, lower screens stay mounted and hidden and only the top one hosts the Duo rail.
 * The delete lands on the 식단 home, where undo is visible, on the rail, and focused.
 */
jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: jest.fn(),
}));
jest.mock('../../navigation/useNavigationActionPlacement', () => ({
  useNavigationActionPlacement: jest.fn(() => 'contextual'),
}));
jest.mock('../dietPrompts', () => ({
  chooseAddPhotoSource: jest.fn(async () => 'album'),
  askForAnotherShot: jest.fn(async () => false),
  explainCameraDenied: jest.fn(async () => false),
  confirmMealDeletion: jest.fn(async () => true),
  askToRetrySave: jest.fn(async () => false),
}));
jest.mock('../dietSession', () => ({
  ...jest.requireActual('../dietSession'),
  localDateKey: () => '2026-12-07',
}));
jest.mock('../mealPhotoNative', () => ({
  ...jest.requireActual('../mealPhotoNative'),
  mealPhotoNative: jest.fn(),
}));

let fixture: Awaited<ReturnType<typeof dietScreenFixture>>;
let rail: readonly NavigationRouteAction[] = [];
let stack: string[] = [];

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

function Stack() {
  const [routes, setRoutes] = useState(['diet#0', 'diet-meal#1']);
  const top = routes[routes.length - 1]!;
  const primary = useNavigationPrimaryActionHost(top);
  rail = primary.actions;
  stack = routes.map(key => key.split('#')[0]!);
  const actions: DietRouteActions = {
    push: name => {
      setRoutes(keys => [...keys, `${name}#${keys.length}`]);
      return null;
    },
    replace: () => null,
    onBack: async () => {
      setRoutes(keys => keys.slice(0, -1));
      return true;
    },
    onHome: async () => {
      setRoutes(keys => keys.slice(0, 1));
      return true;
    },
  };
  return (
    <NavigationRootLayoutContext.Provider value={duo}>
      {routes.map((key, index) => {
        const active = key === top;
        return (
          <View
            key={key}
            style={active ? null : { display: 'none' }}
            testID={`layer-${index}`}
          >
            <FakeStackScreen onTop={active}>
              <NavigationPrimaryActionContext.Provider
                value={active ? primary.host : null}
              >
                {index === 0 ? (
                  <DietHomeRoute actions={actions} />
                ) : (
                  <MealDetailRoute actions={actions} />
                )}
              </NavigationPrimaryActionContext.Provider>
            </FakeStackScreen>
          </View>
        );
      })}
    </NavigationRootLayoutContext.Provider>
  );
}

const layer = (index: number) => within(screen.getByTestId(`layer-${index}`));
const railIds = () => rail.map(action => action.id);
// The card's spoken clock; the host ICU may print 오후 or PM.
const clock = (instant: string) => formatMealClock(instant, 540);

async function openLinkedMeal() {
  const a = await saveMeal('a', '2026-12-07T00:10:00.000Z');
  const b = await saveMeal('b', '2026-12-07T09:40:00.000Z');
  fixture.files.delete(a.photo.id);
  const again = storedResult('a', '2026-12-07T09:10:00');
  fixture.enqueue([again]);
  fixture.session.update({ openMealId: b.mealId });
  await render(
    <DietProviders
      repository={withMealPhotoStamps(fixture.repository, fixture.native)}
      session={fixture.session}
    >
      <Stack />
    </DietProviders>,
  );
  await layer(1).findByTestId(`diet-meal-photo-${b.photo.id}-display`);
  if (!layer(1).queryByTestId('diet-meal-add-photo')) {
    await fireEvent.press(layer(1).getByTestId('diet-meal-photo-manage'));
  }
  await fireEvent.press(layer(1).getByTestId('diet-meal-add-photo'));
  await fireEvent.press(
    await layer(1).findByTestId('diet-notice-open-existing'),
  );
  await layer(2).findByTestId(`diet-meal-photo-${again.id}-display`);
  return { a, b };
}

test('deleting a linked meal lands on the home with visible undo, which takes focus', async () => {
  const announce = jest
    .spyOn(AccessibilityInfo, 'announceForAccessibility')
    .mockImplementation(() => {});
  announce.mockClear();
  // The screens on the stack when each focus move was sent.
  const stacks: string[][] = [];
  const focus = jest
    .spyOn(AccessibilityInfo, 'sendAccessibilityEvent')
    .mockImplementation(() => {
      stacks.push([...stack]);
    });
  const { a, b } = await openLinkedMeal();
  focus.mockClear();
  stacks.length = 0;
  expect(stack).toEqual(['diet', 'diet-meal', 'diet-meal']);
  expect(railIds()).toEqual(['diet-meal-export', 'diet-meal-delete']);

  await act(async () => {
    await rail.find(action => action.id === 'diet-meal-delete')!.onPress();
  });
  // Home, not meal B: the undo bar is shown and the rail leads with undo.
  expect(stack).toEqual(['diet']);
  expect(await screen.findByTestId('diet-undo-bar')).toBeVisible();
  expect(railIds()[0]).toBe('diet-undo-delete');
  expect(fixture.session.getState().pendingUndoMealId).toBe(a.mealId);
  // VoiceOver lands on the undo button, whose label speaks the result once.
  expect(announce).not.toHaveBeenCalled();
  // Sent once, and only after the home is back on top, so the transition cannot cover it.
  await waitFor(() => expect(focus).toHaveBeenCalledTimes(1));
  expect(focus.mock.lastCall?.[0]).toMatchObject({
    props: expect.objectContaining({ testID: 'diet-undo' }),
  });
  expect(stacks).toEqual([['diet']]);
  expect(screen.getByTestId('diet-undo')).toHaveAccessibleName(
    '식사를 지웠어요. 실행 취소',
  );

  await act(async () => {
    await rail.find(action => action.id === 'diet-undo-delete')!.onPress();
  });
  await waitFor(() => expect(screen.queryByTestId('diet-undo-bar')).toBeNull());
  expect(await fixture.repository.readMeal(a.mealId)).not.toBeNull();
  expect(await fixture.repository.readMeal(b.mealId)).not.toBeNull();
});

test('the detail title speaks the meal time, so a linked meal reads differently', async () => {
  const focus = jest
    .spyOn(AccessibilityInfo, 'sendAccessibilityEvent')
    .mockImplementation(() => {});
  await openLinkedMeal();
  const titles = [1, 2].map(
    index =>
      screen.getAllByTestId('diet-meal-title', { includeHiddenElements: true })[
        index - 1
      ]!,
  );
  // The visible title stays "식사"; only the spoken label adds the day and time.
  titles.forEach(title => expect(title).toHaveTextContent('식사'));
  expect(titles[0]).toHaveProp(
    'accessibilityLabel',
    `식사, 12월 7일 ${clock('2026-12-07T09:40:00.000Z')}`,
  );
  expect(titles[1]).toHaveProp(
    'accessibilityLabel',
    `식사, 12월 7일 ${clock('2026-12-07T00:10:00.000Z')}`,
  );
  expect(focus.mock.lastCall?.[0]).toMatchObject({
    props: expect.objectContaining({
      accessibilityLabel: `식사, 12월 7일 ${clock('2026-12-07T00:10:00.000Z')}`,
    }),
  });
});
