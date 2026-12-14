import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { acknowledgeMealExport } from '../dietExportAcknowledgement';
import { MealDetailNoticeSlot } from '../MealDetailNoticeSlot';
import { MealDetailRoute } from '../MealDetailRoute';
import { mealPhotoNative } from '../mealPhotoNative';
import { saveExportMeal } from '../testSupport/dietExportSupport';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';
import { storedResult } from '../testSupport/dietTestSupport';

/**
 * #3307/#3311/#3315 design: 식사 상세 has one notice slot under the title, with the progress
 * banner first, then the export notice, then the detail notice. A finished export or its notice
 * clears the detail notice; an edit starting clears the export one. Synthetic meals only.
 */
jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: jest.fn(),
}));
jest.mock('../dietExportAcknowledgement', () => ({
  acknowledgeMealExport: jest.fn(async () => true),
}));
jest.mock('../dietPrompts', () => ({
  ...jest.requireActual('../dietPrompts'),
  chooseAddPhotoSource: jest.fn(async () => 'album'),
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
  jest.clearAllMocks();
});

async function renderDetail(lost: readonly number[], mealNotice?: string) {
  const meal = await saveExportMeal(
    fixture,
    '2026-12-07T03:34:10.000Z',
    2,
    lost,
  );
  fixture.session.update({
    openMealId: meal.mealId,
    mealNotice: mealNotice ?? null,
  });
  await render(
    <DietProviders repository={fixture.repository} session={fixture.session}>
      <MealDetailRoute actions={fixture.actions} />
    </DietProviders>,
  );
  await screen.findByTestId('diet-meal-photos');
}

const exportButton = () => screen.getByTestId('diet-meal-export');
const partlyMissing = () =>
  screen.queryByText('사진 1장은 찾을 수 없어 빼고 내보냈어요.');

const detailNotice = () => screen.queryByText('예시 안내');
const reject = (code: string) =>
  jest
    .mocked(fixture.native.exportStampedPhotos)
    .mockRejectedValueOnce(Object.assign(new Error(code), { code }));

test('an export that starts, is declined or is cancelled keeps the detail notice', async () => {
  await renderDetail([], '예시 안내');
  expect(await screen.findByText('예시 안내')).toBeVisible();
  await waitFor(() => expect(exportButton()).toBeEnabled());

  jest.mocked(acknowledgeMealExport).mockResolvedValueOnce(false);
  await fireEvent.press(exportButton());
  await waitFor(() => expect(acknowledgeMealExport).toHaveBeenCalled());
  await waitFor(() => expect(exportButton()).toBeEnabled());
  expect(detailNotice()).toBeVisible();

  let close: (value: { status: 'cancelled'; missing: 0 }) => void = () =>
    undefined;
  jest.mocked(fixture.native.exportStampedPhotos).mockImplementationOnce(
    () =>
      new Promise(resolve => {
        close = resolve;
      }),
  );
  await fireEvent.press(exportButton());
  await waitFor(() =>
    expect(fixture.native.exportStampedPhotos).toHaveBeenCalled(),
  );
  // #3315: the sheet is open; the notice, and any link in it, stays.
  expect(detailNotice()).toBeVisible();
  await act(async () => close({ status: 'cancelled', missing: 0 }));
  await waitFor(() => expect(exportButton()).toBeEnabled());
  expect(detailNotice()).toBeVisible();
});

test('a completed export clears the detail notice', async () => {
  await renderDetail([], '예시 안내');
  expect(await screen.findByText('예시 안내')).toBeVisible();
  await waitFor(() => expect(exportButton()).toBeEnabled());
  await fireEvent.press(exportButton());
  await waitFor(() => expect(detailNotice()).toBeNull());
  expect(screen.queryByTestId('diet-notice')).toBeNull();
});

test('an export notice takes the slot from the detail notice', async () => {
  await renderDetail([], '예시 안내');
  expect(await screen.findByText('예시 안내')).toBeVisible();
  await waitFor(() => expect(exportButton()).toBeEnabled());
  reject('MEAL_PHOTO_EXPORT_FAILED');
  await fireEvent.press(exportButton());
  expect(
    await screen.findByText('내보내지 못했어요. 다시 내보내 주세요.'),
  ).toBeVisible();
  expect(detailNotice()).toBeNull();
  expect(screen.getAllByTestId('diet-notice')).toHaveLength(1);
  expect(screen.queryByTestId('diet-notice-retry')).toBeNull();
});

test('a failed export removes the old detail notice, not just its visibility', async () => {
  await renderDetail([], '예시 안내');
  expect(await screen.findByText('예시 안내')).toBeVisible();
  await waitFor(() => expect(exportButton()).toBeEnabled());

  reject('MEAL_PHOTO_EXPORT_FAILED');
  await fireEvent.press(exportButton());
  const failure = '내보내지 못했어요. 다시 내보내 주세요.';
  expect(await screen.findByText(failure)).toBeVisible();
  await waitFor(() => expect(exportButton()).toBeEnabled());

  // A new export clears the export notice on entry. Cancellation is quiet and
  // must not clear a detail notice, so a merely hidden old notice would return.
  jest
    .mocked(fixture.native.exportStampedPhotos)
    .mockResolvedValueOnce({ status: 'cancelled', missing: 0 });
  await fireEvent.press(exportButton());
  await waitFor(() =>
    expect(fixture.native.exportStampedPhotos).toHaveBeenCalledTimes(2),
  );
  await waitFor(() => expect(exportButton()).toBeEnabled());
  expect(screen.queryByText(failure)).toBeNull();
  expect(detailNotice()).toBeNull();
});

test('adding photos clears the export notice, and only one notice shows', async () => {
  await renderDetail([1]);
  await waitFor(() => expect(exportButton()).toBeEnabled());
  await fireEvent.press(exportButton());
  await waitFor(() => expect(partlyMissing()).toBeVisible());
  expect(screen.getAllByTestId('diet-notice')).toHaveLength(1);

  fixture.enqueue([storedResult('c', '2026-12-07T12:34:10')]);
  await fireEvent.press(screen.getByTestId('diet-meal-add-photo'));
  await waitFor(() => expect(partlyMissing()).toBeNull());
  expect(screen.queryAllByTestId('diet-notice').length).toBeLessThan(2);
});

describe('slot order', () => {
  const linked = {
    message: '이미 등록한 사진이에요',
    existingMealId: 'meal-a',
  };
  const exportNotice = { message: '공유 화면을 열지 못했어요.' };

  test('the progress banner shows alone while copies are drawn', async () => {
    await render(
      <MealDetailNoticeSlot
        detailNotice={linked}
        exportNotice={exportNotice}
        onOpenMeal={jest.fn()}
        preparing
      />,
    );
    expect(screen.getByTestId('diet-export-preparing')).toBeVisible();
    expect(screen.queryByTestId('diet-notice')).toBeNull();
  });

  test('the export notice shows alone over the detail notice', async () => {
    await render(
      <MealDetailNoticeSlot
        detailNotice={linked}
        exportNotice={exportNotice}
        onOpenMeal={jest.fn()}
        preparing={false}
      />,
    );
    expect(screen.getAllByTestId('diet-notice')).toHaveLength(1);
    expect(screen.getByText('공유 화면을 열지 못했어요.')).toBeVisible();
    expect(screen.queryByTestId('diet-notice-open-existing')).toBeNull();
    expect(screen.queryByTestId('diet-export-preparing')).toBeNull();
  });

  test('the detail notice keeps its link when nothing outranks it', async () => {
    const onOpenMeal = jest.fn();
    await render(
      <MealDetailNoticeSlot
        detailNotice={linked}
        exportNotice={null}
        onOpenMeal={onOpenMeal}
        preparing={false}
      />,
    );
    await fireEvent.press(screen.getByTestId('diet-notice-open-existing'));
    expect(onOpenMeal).toHaveBeenCalledWith('meal-a');
  });
});
