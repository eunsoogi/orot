import { AccessibilityInfo } from 'react-native';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { confirmMealDeletion } from '../dietPrompts';
import { mealIdsFor } from '../dietRegistration';
import { MealDetailRoute } from '../MealDetailRoute';
import { mealPhotoNative } from '../mealPhotoNative';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';
import { preparedPhoto, storedResult } from '../testSupport/dietTestSupport';

jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: jest.fn(),
}));
jest.mock('../dietPrompts', () => ({
  chooseAddPhotoSource: jest.fn(async () => 'album'),
  askForAnotherShot: jest.fn(async () => false),
  explainCameraDenied: jest.fn(async () => false),
  confirmMealDeletion: jest.fn(async () => true),
}));
jest.mock('../mealPhotoNative', () => ({
  ...jest.requireActual('../mealPhotoNative'),
  mealPhotoNative: jest.fn(),
}));

let fixture: Awaited<ReturnType<typeof dietScreenFixture>>;
let mealId: string;

beforeEach(async () => {
  fixture = await dietScreenFixture();
  jest.mocked(mealPhotoNative).mockReturnValue(fixture.native);
  // No time in the photo: the meal uses the registration time and asks for a check.
  const photo = { ...preparedPhoto('a'), timeSource: 'imported' as const };
  fixture.store(photo.id);
  const drafts = [{ key: photo.id, photos: [photo] }];
  await fixture.repository.saveDrafts(
    drafts,
    mealIdsFor(drafts),
    '2026-12-07T05:00:00.000Z',
  );
  mealId = `meal-${photo.id}`;
  fixture.session.update({ openMealId: mealId });
});

afterEach(() => {
  fixture.close();
  jest.mocked(AccessibilityInfo.sendAccessibilityEvent).mockRestore?.();
});

const focusSpy = () =>
  jest
    .spyOn(AccessibilityInfo, 'sendAccessibilityEvent')
    .mockImplementation(() => {});

async function renderDetail() {
  await render(
    <DietProviders repository={fixture.repository} session={fixture.session}>
      <MealDetailRoute actions={fixture.actions} />
    </DietProviders>,
  );
  await screen.findByTestId('diet-meal-photos');
}

const stored = async () => (await fixture.repository.readMeal(mealId))!;

test('shows the imported-time notice and the source label', async () => {
  await renderDetail();
  expect(screen.getByTestId('diet-meal-time-source')).toHaveTextContent(
    '등록한 시각',
  );
  expect(screen.queryByTestId('diet-meal-time-imported')).toBeNull();
  await fireEvent.press(screen.getByTestId('diet-meal-time-edit'));
  expect(screen.getByTestId('diet-meal-time-imported')).toBeVisible();
  await fireEvent.press(screen.getByTestId('diet-meal-time-cancel'));
  expect((await stored()).meal.timeSource).toBe('imported');
  expect(screen.queryByTestId('diet-meal-time-restore')).toBeNull();
});

test('slot, party size and menu names save as they change', async () => {
  await renderDetail();
  await fireEvent.press(screen.getByTestId('diet-meal-slot'));
  await fireEvent.press(screen.getByTestId('diet-meal-slot-dinner'));
  await waitFor(async () =>
    expect((await stored()).meal.slotSource).toBe('manual'),
  );
  expect((await stored()).meal.slot).toBe('dinner');

  await fireEvent.press(screen.getByTestId('diet-meal-party'));
  await fireEvent.press(screen.getByTestId('diet-meal-party-3'));
  await waitFor(async () => expect((await stored()).meal.partySize).toBe(3));
  await fireEvent.press(screen.getByTestId('diet-meal-party'));
  await fireEvent.press(screen.getByTestId('diet-meal-party-4'));
  await waitFor(async () => expect((await stored()).meal.partySize).toBe(4));
  await fireEvent.press(screen.getByTestId('diet-meal-party'));
  await fireEvent.press(screen.getByTestId('diet-meal-party-unset'));
  await waitFor(async () => expect((await stored()).meal.partySize).toBeNull());

  await fireEvent.press(screen.getByTestId('diet-meal-menu-add'));
  await fireEvent.changeText(
    screen.getByTestId('diet-food-search-input'),
    '김치찌개',
  );
  await fireEvent.press(screen.getByText('‘김치찌개’ 그대로 추가'));
  await waitFor(async () =>
    expect((await stored()).meal.menuItems.map(item => item.name)).toEqual([
      '김치찌개',
    ]),
  );
  expect(screen.queryByTestId('diet-food-search-input')).toBeNull();
});

test('a refused rename shows the stored name again', async () => {
  await renderDetail();
  await fireEvent.press(screen.getByTestId('diet-meal-menu-add'));
  await fireEvent.changeText(
    screen.getByTestId('diet-food-search-input'),
    '김치찌개',
  );
  await fireEvent.press(screen.getByText('‘김치찌개’ 그대로 추가'));
  const field = await screen.findByTestId('diet-meal-menu-item-0');
  await fireEvent(field, 'endEditing', { nativeEvent: { text: '   ' } });
  expect(await screen.findByText('메뉴 이름을 적어 주세요.')).toBeVisible();
  expect(screen.getByTestId('diet-meal-menu-item-0').props.defaultValue).toBe(
    '김치찌개',
  );
  expect((await stored()).meal.menuItems.map(item => item.name)).toEqual([
    '김치찌개',
  ]);
});

test('adding a photo keeps the meal and refuses one that belongs to it already', async () => {
  await renderDetail();
  await fireEvent.press(screen.getByTestId('diet-meal-photo-manage'));
  fixture.enqueue([storedResult('b')]);
  await fireEvent.press(screen.getByTestId('diet-meal-add-photo'));
  await waitFor(async () => expect((await stored()).photos).toHaveLength(2));
  // VoiceOver swipes up and down to change the photo.
  const [firstPhoto, secondPhoto] = (await stored()).photos;
  const pager = await screen.findByTestId(
    `diet-meal-photo-open-${firstPhoto!.id}`,
  );
  expect(pager.props.accessibilityLabel).toBe('식사 사진 1/2');
  await fireEvent(pager, 'accessibilityAction', {
    nativeEvent: { actionName: 'increment' },
  });
  expect(
    screen.getByTestId(`diet-meal-photo-open-${secondPhoto!.id}`).props
      .accessibilityLabel,
  ).toBe('식사 사진 2/2');

  const duplicate = { ...storedResult('a') };
  fixture.enqueue([duplicate]);
  await fireEvent.press(screen.getByTestId('diet-meal-add-photo'));
  expect(await screen.findByText('이미 등록한 사진이에요')).toBeVisible();
  expect(fixture.files.has(duplicate.id)).toBe(false);
});

test('removing the last photo deletes the meal and leaves undo to the home screen', async () => {
  await renderDetail();
  await fireEvent.press(screen.getByTestId('diet-meal-photo-manage'));
  await fireEvent.press(screen.getByTestId('diet-meal-remove-photo'));
  expect(confirmMealDeletion).toHaveBeenCalled();
  await waitFor(() => expect(fixture.actions.onHome).toHaveBeenCalled());
  expect(fixture.session.getState()).toEqual(
    expect.objectContaining({ openMealId: null, pendingUndoMealId: mealId }),
  );
  expect(
    (
      await fixture.repository.loadDay('2026-12-07', {
        from: '2026-12-07',
        to: '2026-12-07',
      })
    ).meals,
  ).toEqual([]);
});

test('loading keeps the page heading and a skeleton', async () => {
  jest
    .spyOn(fixture.repository, 'readMeal')
    .mockReturnValue(new Promise(() => undefined));
  await render(
    <DietProviders repository={fixture.repository} session={fixture.session}>
      <MealDetailRoute actions={fixture.actions} />
    </DietProviders>,
  );
  expect(screen.getByTestId('diet-meal-title')).toBeVisible();
  expect(screen.getByTestId('diet-meal-loading')).toBeVisible();
});

test('a missing meal says so', async () => {
  fixture.session.update({ openMealId: 'meal-gone' });
  await render(
    <DietProviders repository={fixture.repository} session={fixture.session}>
      <MealDetailRoute actions={fixture.actions} />
    </DietProviders>,
  );
  expect(await screen.findByText('이 식사를 찾을 수 없어요.')).toBeVisible();
  expect(screen.getByTestId('diet-meal-title')).toBeVisible();
});

test('VoiceOver moves to the title only once the meal has loaded', async () => {
  const focus = focusSpy();
  let finish: (value: Awaited<ReturnType<typeof stored>>) => void = () => {};
  const loaded = await stored();
  jest
    .spyOn(fixture.repository, 'readMeal')
    .mockReturnValueOnce(new Promise(resolve => (finish = resolve)));
  await render(
    <DietProviders repository={fixture.repository} session={fixture.session}>
      <MealDetailRoute actions={fixture.actions} />
    </DietProviders>,
  );
  expect(screen.getByTestId('diet-meal-loading')).toBeVisible();
  // While loading the title says nothing about the meal, so focus stays put.
  expect(focus).not.toHaveBeenCalled();
  await act(async () => finish(loaded));
  await screen.findByTestId('diet-meal-photos');
  expect(focus).toHaveBeenCalledTimes(1);
  expect(focus.mock.lastCall?.[0]).toMatchObject({
    props: expect.objectContaining({ testID: 'diet-meal-title' }),
  });
});

test('"not found" after a retry moves VoiceOver to the title once', async () => {
  const focus = focusSpy();
  fixture.session.update({ openMealId: 'meal-gone' });
  jest
    .spyOn(fixture.repository, 'readMeal')
    .mockRejectedValueOnce(new Error('synthetic read failure'));
  await render(
    <DietProviders repository={fixture.repository} session={fixture.session}>
      <MealDetailRoute actions={fixture.actions} />
    </DietProviders>,
  );
  const retry = await screen.findByTestId('diet-meal-retry');
  expect(focus).not.toHaveBeenCalled();
  await fireEvent.press(retry);
  expect(await screen.findByText('이 식사를 찾을 수 없어요.')).toBeVisible();
  expect(focus).toHaveBeenCalledTimes(1);
  expect(focus.mock.lastCall?.[0]).toMatchObject({
    props: expect.objectContaining({ testID: 'diet-meal-title' }),
  });
});
