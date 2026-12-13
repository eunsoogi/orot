import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Alert, type AlertButton } from 'react-native';
import { useNavigationActionPlacement } from '../../navigation/useNavigationActionPlacement';
import { DietHomeRoute } from '../DietHomeRoute';
import { mealPhotoNative } from '../mealPhotoNative';
import {
  duo,
  DuoHost,
  pressRail,
  railActions,
} from '../testSupport/dietDuoSupport';
import { saveExportMeal } from '../testSupport/dietExportSupport';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';

jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: jest.fn(),
}));
jest.mock('../../navigation/useNavigationActionPlacement', () => ({
  useNavigationActionPlacement: jest.fn(),
}));
jest.mock('../dietExportAcknowledgement', () => ({
  acknowledgeMealExport: jest.fn(async () => true),
}));
jest.mock('../mealPhotoNative', () => ({
  ...jest.requireActual('../mealPhotoNative'),
  mealPhotoNative: jest.fn(),
}));

const day = '2026-12-07';
let fixture: Awaited<ReturnType<typeof dietScreenFixture>>;
let alertSpy: jest.SpiedFunction<typeof Alert.alert>;
beforeEach(async () => {
  fixture = await dietScreenFixture(day);
  jest.mocked(useNavigationActionPlacement).mockReturnValue('header');
  jest.mocked(mealPhotoNative).mockReturnValue(fixture.native);
  alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
});
afterEach(() => {
  alertSpy.mockRestore();
  return fixture.close();
});

const rows = () => fixture.repository.loadDay(day, { from: day, to: day });
const card = (id: string) => screen.getByTestId(`diet-meal-card-${id}`);
const buttons = () => alertSpy.mock.calls.at(-1)?.[2] as AlertButton[];
async function answer(style: AlertButton['style']) {
  await act(async () =>
    buttons()
      .find(button => button.style === style)
      ?.onPress?.(),
  );
}
async function seed() {
  return Promise.all([
    saveExportMeal(fixture, '2026-12-07T03:00:00.000Z', 2),
    saveExportMeal(fixture, '2026-12-07T04:00:00.000Z', 1),
    saveExportMeal(fixture, '2026-12-07T05:00:00.000Z', 1),
  ]);
}
async function compact() {
  await render(
    <DietProviders repository={fixture.repository} session={fixture.session}>
      <DietHomeRoute actions={fixture.actions} />
    </DietProviders>,
  );
  await screen.findByTestId('diet-meals');
  await fireEvent.press(screen.getByTestId('diet-export-select'));
  await screen.findByTestId('diet-export-delete');
}
const deleteButton = () => screen.getByTestId('diet-export-delete');

it('offers a disabled compact Delete, confirms the exact count, and leaves everything unchanged on cancel', async () => {
  const [first, second] = await seed();
  await compact();
  expect(deleteButton()).toHaveAccessibleName('선택한 식사 삭제');
  expect(deleteButton()).toBeDisabled();
  await fireEvent.press(deleteButton());
  expect(alertSpy).not.toHaveBeenCalled();
  await fireEvent.press(card(first!.mealId));
  await fireEvent.press(card(second!.mealId));
  expect(deleteButton()).not.toBeDisabled();
  await fireEvent.press(deleteButton());
  await fireEvent.press(deleteButton());
  expect(alertSpy).toHaveBeenCalledTimes(1);
  expect(alertSpy.mock.calls[0]?.[0]).toBe('선택한 식사 2개를 삭제할까요?');
  expect(alertSpy.mock.calls[0]?.[1]).toContain('되돌릴 수 없어요.');
  await answer('cancel');
  expect((await rows()).meals).toHaveLength(3);
  expect(deleteButton()).not.toBeDisabled();
  expect(fixture.native.discardPhotos).not.toHaveBeenCalled();
  expect(fixture.native.exportStampedPhotos).not.toHaveBeenCalled();
});

it('selectively removes both chosen meals via the Duo rail and retains only the other meal', async () => {
  const [first, second, kept] = await seed();
  jest.mocked(useNavigationActionPlacement).mockReturnValue('contextual');
  await render(
    <DuoHost fixture={fixture} layout={duo}>
      <DietHomeRoute actions={fixture.actions} />
    </DuoHost>,
  );
  await screen.findByTestId('diet-meals');
  await pressRail('diet-export-select');
  const remove = () =>
    railActions().find(action => action.id === 'diet-export-delete');
  expect(remove()).toEqual(
    expect.objectContaining({ disabled: true, destructive: true }),
  );
  await fireEvent.press(card(first!.mealId));
  await fireEvent.press(card(second!.mealId));
  expect(remove()).toEqual(expect.objectContaining({ disabled: false }));
  await pressRail('diet-export-delete');
  expect((await rows()).meals).toHaveLength(3);
  await answer('destructive');
  await waitFor(async () =>
    expect((await rows()).meals.map(item => item.meal.id)).toEqual([
      kept!.mealId,
    ]),
  );
  expect(fixture.session.getState().pendingUndoMealId).toBeNull();
  expect(fixture.native.exportStampedPhotos).not.toHaveBeenCalled();
});

it('keeps the existing six-second single meal undo after counted confirmation', async () => {
  const [first] = await seed();
  await compact();
  await fireEvent.press(card(first!.mealId));
  await fireEvent.press(deleteButton());
  expect(alertSpy.mock.calls[0]?.[0]).toBe('선택한 식사 1개를 삭제할까요?');
  expect(alertSpy.mock.calls[0]?.[1]).toContain('되돌릴 수 있어요.');
  await answer('destructive');
  expect(await fixture.repository.readMeal(first!.mealId)).toBeNull();
  await screen.findByTestId('diet-undo-bar');
  expect(fixture.session.getState().pendingUndoMealId).toBe(first!.mealId);
  await fireEvent.press(screen.getByTestId('diet-undo'));
  await waitFor(async () =>
    expect(await fixture.repository.readMeal(first!.mealId)).not.toBeNull(),
  );
});

it('does not revive a confirmation after leaving and revisiting the original date', async () => {
  const [first] = await seed();
  await compact();
  await fireEvent.press(card(first!.mealId));
  await fireEvent.press(deleteButton());
  await act(async () => {
    fixture.session.update({ date: '2026-12-08' });
    fixture.session.update({ date: day });
  });
  await answer('destructive');
  expect((await rows()).meals).toHaveLength(3);
  expect(fixture.native.stagePhotoDeletion).not.toHaveBeenCalled();
});

it('keeps selection and displays existing error treatment when a protected deletion fails', async () => {
  const [first] = await seed();
  const del = jest
    .spyOn(fixture.repository, 'deleteSelectedMeals')
    .mockRejectedValueOnce(new Error('synthetic failure'));
  await compact();
  await fireEvent.press(card(first!.mealId));
  await fireEvent.press(deleteButton());
  await answer('destructive');
  await screen.findByTestId('diet-notice');
  expect(del).toHaveBeenCalledTimes(1);
  expect(deleteButton()).not.toBeDisabled();
  expect((await rows()).meals).toHaveLength(3);
});

it('deletes a selected meal even when every local photo copy disappeared after selection', async () => {
  const [first] = await seed();
  await compact();
  await fireEvent.press(card(first!.mealId));
  const selected = await fixture.repository.readMeal(first!.mealId);
  for (const photo of selected!.photos) fixture.files.delete(photo.id);
  expect(deleteButton()).not.toBeDisabled();
  await fireEvent.press(deleteButton());
  await answer('destructive');
  await waitFor(async () =>
    expect(await fixture.repository.readMeal(first!.mealId)).toBeNull(),
  );
  expect(fixture.session.getState().pendingUndoMealId).toBe(first!.mealId);
  // Release the existing undo timer with its normal UI action.
  await fireEvent.press(await screen.findByTestId('diet-undo'));
});
