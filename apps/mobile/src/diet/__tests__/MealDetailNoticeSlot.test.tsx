import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { MealDetailRoute } from '../MealDetailRoute';
import { mealPhotoNative } from '../mealPhotoNative';
import { saveExportMeal } from '../testSupport/dietExportSupport';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';
import { storedResult } from '../testSupport/dietTestSupport';

/**
 * #3307/#3311 design: 식사 상세 has one notice slot under the title. Starting an export clears
 * the detail notice, and an edit starting clears the export one. Synthetic meals only.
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

test('starting an export clears the detail notice', async () => {
  await renderDetail([], '예시 안내');
  expect(await screen.findByText('예시 안내')).toBeVisible();
  await waitFor(() => expect(exportButton()).toBeEnabled());

  await fireEvent.press(exportButton());
  await waitFor(() =>
    expect(fixture.native.exportStampedPhotos).toHaveBeenCalled(),
  );
  expect(screen.queryByText('예시 안내')).toBeNull();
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
