import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { captureDisplayTransitions } from '../../../test-support/displayTransitions';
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
  // The detail and its photo views have independent phase subscriptions.
  // Deliver the transition to every live callback, in registration order.
  const app = captureDisplayTransitions();
  try {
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
    await act(async () => app.move('background'));
    // The OS share request was never queued, so there is no native export to cancel.
    expect(fixture.native.cancelStampedPhotoExport).not.toHaveBeenCalled();
    // Stamping ends after the app left; the sheet never opens.
    await act(async () => stamped({}));
    await waitFor(() =>
      expect(screen.queryByTestId('diet-export-preparing')).toBeNull(),
    );
    expect(screen.queryByTestId('diet-notice')).toBeNull();
    expect(button()).toBeEnabled();
    await act(async () => app.move('active'));
    expect(fixture.native.exportStampedPhotos).not.toHaveBeenCalled();
    expect(screen.getByTestId('diet-meal-photos')).toBeVisible();
  } finally {
    app.restore();
  }
});

test('shares stamped photos directly and retries preparation without hidden metadata', async () => {
  const meal = await renderDetail(1);
  await waitFor(() => expect(button()).toBeEnabled());
  expect(screen.queryByTestId('diet-meal-share-preview')).toBeNull();
  expect(screen.queryByTestId('diet-rendered-preview')).toBeNull();
  expect(fixture.native.exportStampedPhotos).not.toHaveBeenCalled();
  jest
    .mocked(fixture.native.ensureStampedPhotos)
    .mockRejectedValueOnce(new Error());
  await fireEvent.press(button());
  const retry = await screen.findByText('다시 시도');
  expect(fixture.native.exportStampedPhotos).not.toHaveBeenCalled();
  await fireEvent.press(retry);
  await waitFor(() =>
    expect(fixture.native.exportStampedPhotos).toHaveBeenCalledTimes(1),
  );
  const [items, anchor] = jest.mocked(fixture.native.exportStampedPhotos).mock
    .calls[0]!;
  expect(anchor).toBe('diet-meal-export');
  expect(items.map(({ id }) => id)).toEqual([meal.photoIds[0]]);
  for (const item of items)
    expect(Object.keys(item).sort()).toEqual(['id', 'key', 'name', 'text']);
});
