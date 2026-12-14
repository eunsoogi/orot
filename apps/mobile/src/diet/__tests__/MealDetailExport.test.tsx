import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import { acknowledgeMealExport } from '../dietExportAcknowledgement';
import { MealDetailRoute } from '../MealDetailRoute';
import { mealPhotoNative } from '../mealPhotoNative';
import { saveExportMeal } from '../testSupport/dietExportSupport';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';

/** SPEC 4.3, DESIGN_SPEC 4.3: "내보내기" under the detail photos. Synthetic meals only. */
jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: jest.fn(),
}));
jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);
jest.mock('../dietExportAcknowledgement', () => ({
  acknowledgeMealExport: jest.fn(async () => true),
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

async function renderDetail(count: number, lost: readonly number[] = []) {
  const meal = await saveExportMeal(
    fixture,
    '2026-12-07T03:34:10.000Z',
    count,
    lost,
  );
  fixture.session.update({ openMealId: meal.mealId });
  await render(
    <DietProviders repository={fixture.repository} session={fixture.session}>
      <MealDetailRoute actions={fixture.actions} />
    </DietProviders>,
  );
  await screen.findByTestId('diet-meal-photos');
  return meal;
}

const button = () => screen.getByTestId('diet-meal-export');

test('the button follows the photos and exports this meal from its own anchor', async () => {
  const meal = await renderDetail(2);
  await waitFor(() => expect(button()).toBeEnabled());
  expect(button().props.accessibilityLabel).toBe('이 식사 내보내기, 사진 2장');
  await fireEvent.press(button());
  await waitFor(() =>
    expect(fixture.native.exportStampedPhotos).toHaveBeenCalledTimes(1),
  );
  const [items, anchor] = jest.mocked(fixture.native.exportStampedPhotos).mock
    .calls[0]!;
  expect(anchor).toBe('diet-meal-export');
  expect(items.map(item => [item.id, item.name])).toEqual([
    [meal.photoIds[0], 'orot-meal-20261207-1234-1.jpg'],
    [meal.photoIds[1], 'orot-meal-20261207-1234-2.jpg'],
  ]);
});

test('a meal whose photos are all gone cannot be exported', async () => {
  await renderDetail(1, [0]);
  await waitFor(() =>
    expect(button().props.accessibilityLabel).toBe('이 식사 내보내기'),
  );
  expect(button()).toBeDisabled();
});

test('"시각 고치기" open turns the button off until it closes', async () => {
  await renderDetail(1);
  await waitFor(() => expect(button()).toBeEnabled());
  await fireEvent.press(screen.getByTestId('diet-meal-time-edit'));
  await waitFor(() => expect(button()).toBeDisabled());
  await fireEvent.press(await screen.findByTestId('diet-meal-time-cancel'));
  await waitFor(() => expect(button()).toBeEnabled());
});

test('while exporting the button is busy and a second press does nothing', async () => {
  let finish: (value: { status: 'completed'; missing: number }) => void = () =>
    undefined;
  jest.mocked(fixture.native.exportStampedPhotos).mockImplementationOnce(
    () =>
      new Promise(resolve => {
        finish = resolve;
      }),
  );
  await renderDetail(1);
  await waitFor(() => expect(button()).toBeEnabled());
  await fireEvent.press(button());
  await waitFor(() => expect(button()).toBeDisabled());
  await fireEvent.press(button());
  expect(fixture.native.exportStampedPhotos).toHaveBeenCalledTimes(1);
  await act(async () => finish({ status: 'completed', missing: 0 }));
  await waitFor(() => expect(button()).toBeEnabled());
  expect(screen.queryByTestId('diet-notice')).toBeNull();
});

test('declining the first-export notice opens nothing', async () => {
  jest.mocked(acknowledgeMealExport).mockResolvedValueOnce(false);
  await renderDetail(1);
  await waitFor(() => expect(button()).toBeEnabled());
  await fireEvent.press(button());
  await waitFor(() => expect(acknowledgeMealExport).toHaveBeenCalled());
  expect(fixture.native.exportStampedPhotos).not.toHaveBeenCalled();
});

test('slow preparing shows progress, and leaving the foreground cancels it', async () => {
  let onChange: ((state: AppStateStatus) => void) | undefined;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((type, fn) => {
    if (type === 'change') onChange = fn as typeof onChange;
    return { remove: jest.fn() } as never;
  });
  let stamped: (value: Record<string, never>) => void = () => undefined;
  jest.mocked(fixture.native.ensureStampedPhotos).mockImplementationOnce(
    () =>
      new Promise(resolve => {
        stamped = resolve;
      }),
  );
  await renderDetail(1);
  await waitFor(() => expect(button()).toBeEnabled());
  await fireEvent.press(button());
  expect(
    await screen.findByTestId('diet-export-preparing', {}, { timeout: 2000 }),
  ).toHaveTextContent('내보낼 사진을 준비하고 있어요.');
  await act(async () => onChange?.('background'));
  // The OS share request was never queued, so there is no native export to cancel.
  expect(fixture.native.cancelStampedPhotoExport).not.toHaveBeenCalled();
  // Stamping ends after the app left; the sheet never opens.
  await act(async () => stamped({}));
  await waitFor(() =>
    expect(screen.queryByTestId('diet-export-preparing')).toBeNull(),
  );
  expect(screen.queryByTestId('diet-notice')).toBeNull();
  expect(button()).toBeEnabled();
  expect(fixture.native.exportStampedPhotos).not.toHaveBeenCalled();
});

test('preview stays in a sheet, gates export on failure, and recovers on retry', async () => {
  jest
    .mocked(fixture.native.previewStampedPhotos)
    .mockRejectedValueOnce(new Error('preview failed'));
  await renderDetail(1);
  expect(screen.queryByTestId('diet-rendered-preview')).toBeNull();
  await waitFor(() =>
    expect(fixture.native.previewStampedPhotos).toHaveBeenCalledTimes(1),
  );
  expect(button()).toBeDisabled();
  await fireEvent.press(screen.getByTestId('diet-meal-share-preview'));
  const retry = await screen.findByText('다시 시도');
  await fireEvent.press(retry);
  const previewImage = await screen.findByTestId('diet-rendered-preview');
  expect(previewImage.props.accessibilityLabel).toBe(
    '내보내기 미리보기 사진 1 / 1',
  );
  await waitFor(() => expect(button()).toBeEnabled());
});

test('retry uses only the caption still visible after withdrawing party size', async () => {
  await renderDetail(1);
  await waitFor(() => expect(button()).toBeEnabled());
  await fireEvent.press(screen.getByTestId('diet-meal-party-2'));
  await fireEvent.press(screen.getByTestId('diet-meal-share-preview'));
  const toggle = () => screen.getByLabelText('인원 표시');
  await waitFor(() => expect(toggle()).toBeEnabled());
  await fireEvent(toggle(), 'valueChange', true);
  await screen.findByText('2명 · 오롯');
  jest
    .mocked(fixture.native.ensureStampedPhotos)
    .mockRejectedValueOnce(new Error());
  await fireEvent.press(screen.getByTestId('diet-meal-preview-export'));
  const retry = await screen.findByText('다시 시도');
  expect(fixture.native.exportStampedPhotos).not.toHaveBeenCalled();
  await fireEvent(toggle(), 'valueChange', false);
  expect(screen.getByText('오롯')).toBeVisible();
  expect(screen.queryByText('2명 · 오롯')).toBeNull();
  await fireEvent.press(retry);
  await waitFor(() =>
    expect(fixture.native.exportStampedPhotos).toHaveBeenCalledTimes(1),
  );
  expect(
    jest.mocked(fixture.native.exportStampedPhotos).mock.calls[0]![0],
  ).toMatchObject([{ caption: '오롯' }]);
});
