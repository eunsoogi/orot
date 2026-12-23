import '../../../test-support/mocks/navigationLeaveRegistration';
import '../testSupport/mockMealPhotoNative';
import '../testSupport/mockMealSessionDate';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { DietHomeRoute } from '../DietHomeRoute';
import { mealPhotoNative } from '../mealPhotoNative';
import { saveExportMeal } from '../testSupport/dietExportSupport';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';

/** SPEC 4.2-4.6, DESIGN_SPEC 5-6: 식단 목록 selection and export. Synthetic meals only. */
jest.mock('../dietExportAcknowledgement', () => ({
  acknowledgeMealExport: jest.fn(async () => true),
}));

let fixture: Awaited<ReturnType<typeof dietScreenFixture>>;

beforeEach(async () => {
  fixture = await dietScreenFixture('2026-12-07');
  jest.mocked(mealPhotoNative).mockReturnValue(fixture.native);
});

afterEach(() => {
  fixture.close();
  jest.restoreAllMocks();
});

async function renderHome() {
  await render(
    <DietProviders repository={fixture.repository} session={fixture.session}>
      <DietHomeRoute actions={fixture.actions} />
    </DietProviders>,
  );
}

const card = (mealId: string) => screen.getByTestId(`diet-meal-card-${mealId}`);
const selected = (counts: string) =>
  expect(screen.getByTestId('diet-export-execute')).toHaveAccessibleName(
    new RegExp(counts),
  );
const startSelection = async () => {
  await waitFor(() =>
    expect(screen.getByTestId('diet-export-select')).toBeEnabled(),
  );
  await fireEvent.press(screen.getByTestId('diet-export-select'));
  await screen.findByTestId('diet-export-cancel');
};
const exportedNames = (call = 0) =>
  jest
    .mocked(fixture.native.exportStampedPhotos)
    .mock.calls[call]![0].map(item => item.name);

test('the header export is off without meals and sits left of "+"', async () => {
  await renderHome();
  await screen.findByTestId('diet-empty');
  expect(screen.getByTestId('diet-export-select')).toBeDisabled();
  const header = screen.getByTestId('diet-export-select').parent!;
  const ids = header.children.map(
    child => (child as { props: { testID?: string } }).props.testID,
  );
  expect(ids.indexOf('diet-export-select')).toBeLessThan(
    ids.indexOf('diet-add'),
  );
});

test('choosing meals exports their photos in time order and a finished share ends the mode', async () => {
  const lunch = await saveExportMeal(fixture, '2026-12-07T03:34:10.000Z', 2);
  const breakfast = await saveExportMeal(
    fixture,
    '2026-12-06T23:05:00.000Z',
    1,
  );
  await renderHome();
  await screen.findByTestId('diet-meals');
  await startSelection();
  expect(screen.queryByTestId('diet-add')).toBeNull();
  expect(screen.queryByTestId('diet-export-select')).toBeNull();
  expect(screen.getByTestId('diet-export-execute')).toBeDisabled();

  await fireEvent.press(card(lunch.mealId));
  await fireEvent.press(card(breakfast.mealId));
  selected('식사 2개, 사진 3장 내보내기');
  expect(card(lunch.mealId)).toBeSelected();
  expect(fixture.actions.push).not.toHaveBeenCalled();

  await fireEvent.press(screen.getByTestId('diet-export-execute'));
  await waitFor(() =>
    expect(screen.queryByTestId('diet-export-cancel')).toBeNull(),
  );
  expect(exportedNames()).toEqual([
    'orot-meal-20261207-0805-1.jpg',
    'orot-meal-20261207-1234-1.jpg',
    'orot-meal-20261207-1234-2.jpg',
  ]);
  expect(fixture.native.exportStampedPhotos).toHaveBeenCalledWith(
    expect.any(Array),
    'diet-export-execute',
  );
  expect(screen.getByTestId('diet-add')).toBeVisible();
});

test('meals past 20 photos can be chosen, and the export takes and names the first 20', async () => {
  const meals = [];
  for (const hour of ['00', '01', '02', '03', '04'])
    meals.push(
      await saveExportMeal(fixture, `2026-12-07T${hour}:00:00.000Z`, 5),
    );
  await renderHome();
  await screen.findByTestId('diet-meals');
  await startSelection();
  expect(screen.queryByTestId('diet-select-day-toggle')).toBeNull();
  for (const meal of meals.slice(0, 4))
    await fireEvent.press(card(meal.mealId));
  selected('식사 4개, 사진 20장 내보내기');
  expect(screen.queryByTestId('diet-notice')).toBeNull();

  await fireEvent.press(card(meals[4]!.mealId));
  expect(card(meals[4]!.mealId)).toBeSelected();
  selected('식사 5개, 사진 25장 중 앞의 20장 내보내기');
  expect(
    screen.getByText(
      '한 번에 사진 20장까지 내보낼 수 있어요. 지금 내보내면 앞의 20장만 내보내요.',
    ),
  ).toBeVisible();

  await fireEvent.press(screen.getByTestId('diet-export-execute'));
  expect(
    await screen.findByText(
      '사진 25장 중 앞의 20장을 내보냈어요. 한 번에 20장까지 내보낼 수 있어요.',
    ),
  ).toBeVisible();
  expect(
    jest
      .mocked(fixture.native.exportStampedPhotos)
      .mock.calls[0]![0].map(item => item.id),
  ).toEqual(meals.slice(0, 4).flatMap(meal => meal.photoIds));
});

test('the selection survives a date change and meals without files cannot be chosen', async () => {
  const today = await saveExportMeal(fixture, '2026-12-07T03:00:00.000Z', 1);
  const lost = await saveExportMeal(
    fixture,
    '2026-12-07T04:00:00.000Z',
    1,
    [0],
  );
  const yesterday = await saveExportMeal(
    fixture,
    '2026-12-06T03:00:00.000Z',
    2,
  );
  await renderHome();
  await screen.findByTestId('diet-meals');
  await startSelection();
  await waitFor(() => expect(card(lost.mealId)).toBeDisabled());
  expect(
    screen.getByText('사진을 찾을 수 없어 내보낼 수 없어요'),
  ).toBeVisible();
  await fireEvent.press(card(lost.mealId));
  await fireEvent.press(card(today.mealId));
  await act(async () => fixture.session.update({ date: '2026-12-06' }));
  await waitFor(() => card(yesterday.mealId));
  expect(screen.getByTestId('diet-export-cancel')).toBeVisible();
  await fireEvent.press(card(yesterday.mealId));
  selected('식사 2개, 사진 3장 내보내기');
  await fireEvent.press(screen.getByTestId('diet-export-execute'));
  await waitFor(() => expect(exportedNames()).toHaveLength(3));
});

test('a selected meal remains removable if its photo becomes unavailable', async () => {
  const meal = await saveExportMeal(fixture, '2026-12-07T03:00:00.000Z', 1);
  await renderHome();
  await screen.findByTestId('diet-meals');
  await startSelection();
  await waitFor(() => expect(card(meal.mealId)).toBeEnabled());
  await fireEvent.press(card(meal.mealId));
  selected('식사 1개, 사진 1장 내보내기');
  fixture.files.clear();
  await act(async () => fixture.session.changed());
  await waitFor(() =>
    expect(card(meal.mealId).props.accessibilityLabel).toContain(
      '내보낼 수 없어요',
    ),
  );
  expect(card(meal.mealId)).toBeEnabled();
  await fireEvent.press(card(meal.mealId));
  selected('식사 0개, 사진 0장 내보내기');
});

test('a cancelled sheet keeps the selection quietly; a partly missing export says so', async () => {
  const meal = await saveExportMeal(fixture, '2026-12-07T03:00:00.000Z', 2);
  jest
    .mocked(fixture.native.exportStampedPhotos)
    .mockResolvedValueOnce({ status: 'cancelled', missing: 1 })
    .mockResolvedValueOnce({ status: 'completed', missing: 1 });
  await renderHome();
  await screen.findByTestId('diet-meals');
  await startSelection();
  await fireEvent.press(card(meal.mealId));
  await fireEvent.press(screen.getByTestId('diet-export-execute'));
  await waitFor(() =>
    expect(fixture.native.exportStampedPhotos).toHaveBeenCalledTimes(1),
  );
  expect(screen.getByTestId('diet-export-cancel')).toBeVisible();
  selected('식사 1개, 사진 2장 내보내기');
  // Closing the sheet exported nothing, so it does not say photos were left out.
  expect(screen.queryByTestId('diet-notice')).toBeNull();
  await fireEvent.press(screen.getByTestId('diet-export-execute'));
  expect(
    await screen.findByText('사진 1장은 찾을 수 없어 빼고 내보냈어요.'),
  ).toBeVisible();
  expect(screen.queryByTestId('diet-export-cancel')).toBeNull();
});

test('stamping that fails opens no sheet and offers "다시 시도"', async () => {
  const meal = await saveExportMeal(fixture, '2026-12-07T03:00:00.000Z', 1);
  jest.mocked(fixture.native.exportStampedPhotos).mockRejectedValueOnce(
    Object.assign(new Error('stamp'), {
      code: 'MEAL_PHOTO_EXPORT_STAMP_FAILED',
    }),
  );
  await renderHome();
  await screen.findByTestId('diet-meals');
  await startSelection();
  await fireEvent.press(card(meal.mealId));
  await fireEvent.press(screen.getByTestId('diet-export-execute'));
  expect(
    await screen.findByText('내보낼 이미지를 만들지 못했어요.'),
  ).toBeVisible();
  expect(screen.getByTestId('diet-export-cancel')).toBeVisible();
  await fireEvent.press(screen.getByTestId('diet-notice-retry'));
  await waitFor(() =>
    expect(fixture.native.exportStampedPhotos).toHaveBeenCalledTimes(2),
  );
  await waitFor(() =>
    expect(screen.queryByTestId('diet-export-cancel')).toBeNull(),
  );
});
