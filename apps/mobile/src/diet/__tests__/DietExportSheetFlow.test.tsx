import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { DietHomeRoute } from '../DietHomeRoute';
import { mealPhotoNative } from '../mealPhotoNative';
import { MEAL_EXPORT_PHOTO_LIMIT } from '../mealPhotoExport';
import { saveExportMeal } from '../testSupport/dietExportSupport';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';

/** #3307 design review: the banner and notices around the share sheet. Synthetic meals only. */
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
  return render(
    <DietProviders repository={fixture.repository} session={fixture.session}>
      <DietHomeRoute actions={fixture.actions} />
    </DietProviders>,
  );
}

const card = (mealId: string) => screen.getByTestId(`diet-meal-card-${mealId}`);
const execute = () => screen.getByTestId('diet-export-execute');
const startSelection = async () => {
  await screen.findByTestId('diet-meals');
  await waitFor(() =>
    expect(screen.getByTestId('diet-export-select')).toBeEnabled(),
  );
  await fireEvent.press(screen.getByTestId('diet-export-select'));
  await screen.findByTestId('diet-export-cancel');
};
const limitNotice = () =>
  screen.queryByText(
    `한 번에 사진 ${MEAL_EXPORT_PHOTO_LIMIT}장까지 내보낼 수 있어요.`,
  );

async function seedMealsAtPhotoLimit() {
  const meals = [];
  for (let count = 0; count < MEAL_EXPORT_PHOTO_LIMIT; count += 5) {
    const hour = String(meals.length).padStart(2, '0');
    meals.push(
      await saveExportMeal(
        fixture,
        `2026-12-07T${hour}:00:00.000Z`,
        Math.min(5, MEAL_EXPORT_PHOTO_LIMIT - count),
      ),
    );
  }
  const hour = String(meals.length).padStart(2, '0');
  const overflow = await saveExportMeal(
    fixture,
    `2026-12-07T${hour}:00:00.000Z`,
    1,
  );
  return { meals, overflow };
}

async function reachPhotoLimit({
  meals,
  overflow,
}: Awaited<ReturnType<typeof seedMealsAtPhotoLimit>>) {
  await renderHome();
  await screen.findByTestId('diet-meals');
  await waitFor(() =>
    expect(card(meals[0]!.mealId).props.accessibilityActions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'selectForExport' }),
      ]),
    ),
  );
  await fireEvent(card(meals[0]!.mealId), 'longPress');
  await screen.findByTestId('diet-export-cancel');
  for (const meal of meals.slice(1)) await fireEvent.press(card(meal.mealId));
  await fireEvent.press(card(overflow.mealId));
  expect(card(overflow.mealId)).not.toBeSelected();
  expect(screen.queryByTestId('diet-select-day-toggle')).toBeNull();
}

test('an open sheet past one second shows no banner, and the button waits for it to close', async () => {
  const meal = await saveExportMeal(fixture, '2026-12-07T03:00:00.000Z', 1);
  let close: (value: { status: 'cancelled'; missing: 0 }) => void = () =>
    undefined;
  jest.mocked(fixture.native.exportStampedPhotos).mockImplementationOnce(
    () =>
      new Promise(resolve => {
        close = resolve;
      }),
  );
  await renderHome();
  await startSelection();
  await fireEvent.press(card(meal.mealId));
  await fireEvent.press(execute());
  await waitFor(() =>
    expect(fixture.native.exportStampedPhotos).toHaveBeenCalled(),
  );
  // Stamped copies are ready and the sheet is up; wait past the banner delay.
  await act(async () => new Promise<void>(done => setTimeout(done, 1200)));
  expect(screen.queryByTestId('diet-export-preparing')).toBeNull();
  expect(execute()).toBeDisabled();

  await act(async () => close({ status: 'cancelled', missing: 0 }));
  await waitFor(() => expect(execute()).toBeEnabled());
  expect(screen.queryByTestId('diet-export-preparing')).toBeNull();
});

test('the limit notice leaves with the selection mode', async () => {
  const seeded = await seedMealsAtPhotoLimit();
  await reachPhotoLimit(seeded);
  expect(limitNotice()).toBeVisible();
  expect(screen.getByTestId('diet-export-execute')).toHaveAccessibleName(
    new RegExp(`사진 ${MEAL_EXPORT_PHOTO_LIMIT}장 내보내기`),
  );

  await fireEvent.press(screen.getByTestId('diet-export-cancel'));
  await waitFor(() =>
    expect(screen.queryByTestId('diet-export-cancel')).toBeNull(),
  );
  expect(limitNotice()).toBeNull();
});

test('an export notice that replaced the limit one stays when the selection ends', async () => {
  const seeded = await seedMealsAtPhotoLimit();
  jest
    .mocked(fixture.native.ensureStampedPhotos)
    .mockImplementationOnce(async requests =>
      Object.fromEntries(
        requests.map(({ id }) => [
          id,
          { status: 'failed' as const, reason: 'storage_full' as const },
        ]),
      ),
    );
  await reachPhotoLimit(seeded);
  expect(limitNotice()).toBeVisible();

  await fireEvent.press(execute());
  const storageFull = () => screen.queryByText('기기 저장 공간이 부족해요.');
  await waitFor(() => expect(storageFull()).toBeVisible());
  expect(limitNotice()).toBeNull();
  expect(fixture.native.exportStampedPhotos).not.toHaveBeenCalled();

  await fireEvent.press(screen.getByTestId('diet-export-cancel'));
  await waitFor(() =>
    expect(screen.queryByTestId('diet-export-cancel')).toBeNull(),
  );
  expect(storageFull()).toBeVisible();
});

test('leaving the tab drops the selection', async () => {
  const meal = await saveExportMeal(fixture, '2026-12-07T03:00:00.000Z', 2);
  const home = await renderHome();
  await startSelection();
  await fireEvent.press(card(meal.mealId));
  expect(screen.getByTestId('diet-export-execute')).toHaveAccessibleName(
    /식사 1개, 사진 2장 내보내기/,
  );
  // Another tab unmounts the home; coming back starts outside selection.
  await home.unmount();
  await renderHome();
  await screen.findByTestId('diet-meals');
  expect(screen.queryByTestId('diet-export-cancel')).toBeNull();
  expect(screen.getByTestId('diet-export-select')).toBeVisible();
});

test('three meals preview one collage and cancellation allows four individual stamped photos', async () => {
  const meals = [];
  for (const [hour, count] of [
    [1, 1],
    [2, 2],
    [3, 1],
  ] as const)
    meals.push(
      await saveExportMeal(
        fixture,
        '2026-12-07T0' + hour + ':00:00.000Z',
        count,
      ),
    );
  const send = jest
    .mocked(fixture.native.exportStampedPhotos)
    .mockResolvedValue({ status: 'cancelled', missing: 0 });
  await renderHome();
  await startSelection();
  for (const meal of meals) await fireEvent.press(card(meal.mealId));
  expect(await screen.findByText(/하루 콜라주 1장/)).toBeVisible();
  expect(await screen.findAllByTestId('diet-rendered-preview')).toHaveLength(1);
  await fireEvent.press(execute());
  await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  const first = send.mock.calls[0]![0];
  expect(first).toHaveLength(4);
  expect(
    first.every(item => item.previewDigest === 'sha256:' + '0'.repeat(64)),
  ).toBe(true);
  expect(first.every(item => item.heading && item.text)).toBe(true);
  await fireEvent(screen.getByLabelText('하루 콜라주'), 'valueChange', false);
  expect(await screen.findByText(/사진별 4장/)).toBeVisible();
  expect(await screen.findAllByTestId('diet-rendered-preview')).toHaveLength(4);
  await fireEvent.press(execute());
  await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  expect(
    send.mock.calls[1]![0].map(item => [item.id, item.text, item.heading]),
  ).toEqual(first.map(item => [item.id, item.text, '']));
});

test('home export stays disabled when preview fails and recovers via retry', async () => {
  const meal = await saveExportMeal(fixture, '2026-12-07T01:00:00.000Z', 1);
  jest
    .mocked(fixture.native.previewStampedPhotos)
    .mockRejectedValueOnce(new Error('preview failed'));
  await renderHome();
  await startSelection();
  await fireEvent.press(card(meal.mealId));
  const retry = await screen.findByText('다시 시도');
  expect(execute()).toBeDisabled();
  await fireEvent.press(retry);
  await screen.findByTestId('diet-rendered-preview');
  await waitFor(() => expect(execute()).toBeEnabled());
});
