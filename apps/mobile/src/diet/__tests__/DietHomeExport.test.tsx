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
jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: jest.fn(),
}));
jest.mock('../dietExportAcknowledgement', () => ({
  acknowledgeMealExport: jest.fn(async () => true),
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
const counter = () => screen.getByTestId('diet-selection-counter');
const startSelection = async () => {
  await waitFor(() =>
    expect(screen.getByTestId('diet-export-select')).toBeEnabled(),
  );
  await fireEvent.press(screen.getByTestId('diet-export-select'));
  await screen.findByTestId('diet-selection-bar');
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
  expect(counter()).toHaveTextContent('식사 2개 · 사진 3장');
  expect(card(lunch.mealId)).toBeSelected();
  expect(fixture.actions.push).not.toHaveBeenCalled();

  await fireEvent.press(screen.getByTestId('diet-export-execute'));
  await waitFor(() =>
    expect(screen.queryByTestId('diet-selection-bar')).toBeNull(),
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

test('the 20-photo limit leaves later meals unchosen and "이날 전체 선택" stops early', async () => {
  const meals = [];
  for (const hour of ['00', '01', '02', '03', '04'])
    meals.push(
      await saveExportMeal(fixture, `2026-12-07T${hour}:00:00.000Z`, 5),
    );
  await renderHome();
  await screen.findByTestId('diet-meals');
  await startSelection();
  await fireEvent.press(screen.getByTestId('diet-select-day-toggle'));
  expect(counter()).toHaveTextContent('식사 4개 · 사진 20장');
  expect(card(meals[0]!.mealId)).toBeSelected();
  expect(card(meals[3]!.mealId)).toBeSelected();
  expect(card(meals[4]!.mealId)).not.toBeSelected();
  expect(
    screen.getByText('한 번에 사진 20장까지 내보낼 수 있어요.'),
  ).toBeVisible();

  await fireEvent.press(card(meals[4]!.mealId));
  expect(counter()).toHaveTextContent('식사 4개 · 사진 20장');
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
  expect(screen.getByTestId('diet-selection-bar')).toBeVisible();
  await fireEvent.press(card(yesterday.mealId));
  expect(counter()).toHaveTextContent('식사 2개 · 사진 3장');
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
  expect(counter()).toHaveTextContent('식사 1개 · 사진 1장');
  fixture.files.clear();
  await act(async () =>
    fixture.session.update({
      revision: fixture.session.getState().revision + 1,
    }),
  );
  await waitFor(() =>
    expect(card(meal.mealId).props.accessibilityLabel).toContain(
      '내보낼 수 없어요',
    ),
  );
  expect(card(meal.mealId)).toBeEnabled();
  await fireEvent.press(card(meal.mealId));
  expect(counter()).toHaveTextContent('식사 0개 · 사진 0장');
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
  expect(screen.getByTestId('diet-selection-bar')).toBeVisible();
  expect(counter()).toHaveTextContent('식사 1개 · 사진 2장');
  // Closing the sheet exported nothing, so it does not say photos were left out.
  expect(screen.queryByTestId('diet-notice')).toBeNull();
  await fireEvent.press(screen.getByTestId('diet-export-execute'));
  expect(
    await screen.findByText('사진 1장은 찾을 수 없어 빼고 내보냈어요.'),
  ).toBeVisible();
  expect(screen.queryByTestId('diet-selection-bar')).toBeNull();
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
  expect(screen.getByTestId('diet-selection-bar')).toBeVisible();
  await fireEvent.press(screen.getByTestId('diet-notice-retry'));
  await waitFor(() =>
    expect(fixture.native.exportStampedPhotos).toHaveBeenCalledTimes(2),
  );
  await waitFor(() =>
    expect(screen.queryByTestId('diet-selection-bar')).toBeNull(),
  );
});
