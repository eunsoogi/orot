import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { DietHomeRoute } from '../DietHomeRoute';
import { mealPhotoNative } from '../mealPhotoNative';
import { saveExportMeal } from '../testSupport/dietExportSupport';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';

jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: jest.fn(),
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
afterEach(() => fixture.close());

async function mount(actions = fixture.actions) {
  const view = await render(
    <DietProviders repository={fixture.repository} session={fixture.session}>
      <DietHomeRoute actions={actions} />
    </DietProviders>,
  );
  await screen.findByTestId('diet-meals');
  return view;
}
const card = (id: string) => screen.getByTestId(`diet-meal-card-${id}`);
const titleLayout = () =>
  StyleSheet.flatten(screen.getByTestId('diet-home-title-row').props.style);

test('long press enters selection with only its meal and no title height change or export', async () => {
  const first = await saveExportMeal(fixture, '2026-12-07T03:00:00.000Z', 2);
  const other = await saveExportMeal(fixture, '2026-12-07T04:00:00.000Z', 1);
  await mount();
  const before = titleLayout();
  await waitFor(() =>
    expect(card(first.mealId).props.accessibilityActions).toContainEqual({
      name: 'selectForExport',
      label: '내보낼 식사로 선택',
    }),
  );
  await fireEvent(card(first.mealId), 'longPress');
  expect(card(first.mealId)).toBeSelected();
  expect(card(other.mealId)).not.toBeSelected();
  expect(screen.getByTestId('diet-export-execute')).toHaveAccessibleName(
    '식사 1개, 사진 2장 내보내기',
  );
  expect(screen.queryByTestId('diet-selection-counter')).toBeNull();
  expect(screen.queryByTestId('diet-selection-bar')).toBeNull();
  expect(screen.queryByTestId('diet-select-day-toggle')).toBeNull();
  expect(titleLayout()).toEqual(before);
  expect(
    within(screen.getByTestId('diet-home-title-row')).getByTestId(
      'diet-export-cancel',
    ),
  ).toBeVisible();
  expect(fixture.native.exportStampedPhotos).not.toHaveBeenCalled();
  expect(fixture.actions.push).not.toHaveBeenCalled();
  await fireEvent(card(first.mealId), 'longPress');
  expect(card(first.mealId)).toBeSelected();
  await fireEvent.press(screen.getByTestId('diet-export-cancel'));
  expect(screen.queryByTestId('diet-selection-bar')).toBeNull();
  await fireEvent.press(card(first.mealId));
  expect(fixture.actions.push).toHaveBeenCalledTimes(1);
});

test('photo drag blocks long press; the accessibility action still selects the exact row', async () => {
  const meal = await saveExportMeal(fixture, '2026-12-07T03:00:00.000Z', 2);
  await mount();
  await waitFor(() =>
    expect(card(meal.mealId).props.accessibilityActions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'selectForExport' }),
      ]),
    ),
  );
  await fireEvent(
    within(card(meal.mealId)).getByTestId('diet-meal-card-photo-area', {
      includeHiddenElements: true,
    }),
    'layout',
    { nativeEvent: { layout: { width: 320 } } },
  );
  await fireEvent(card(meal.mealId), 'pressIn');
  await fireEvent(
    within(card(meal.mealId)).getByTestId('diet-meal-card-pager', {
      includeHiddenElements: true,
    }),
    'scrollBeginDrag',
  );
  await fireEvent(card(meal.mealId), 'longPress');
  expect(card(meal.mealId)).not.toBeSelected();
  expect(screen.queryByTestId('diet-export-execute')).toBeNull();
  await fireEvent(card(meal.mealId), 'accessibilityAction', {
    nativeEvent: { actionName: 'selectForExport' },
  });
  expect(card(meal.mealId)).toBeSelected();
  expect(fixture.actions.push).not.toHaveBeenCalled();
  expect(fixture.native.exportStampedPhotos).not.toHaveBeenCalled();
});

test('unavailable photos and a retired route cannot start selection', async () => {
  const missing = await saveExportMeal(
    fixture,
    '2026-12-07T03:00:00.000Z',
    1,
    [0],
  );
  const meal = await saveExportMeal(fixture, '2026-12-07T04:00:00.000Z', 1);
  let current = true;
  await mount({
    ...fixture.actions,
    ownership: { isCurrent: () => current, subscribe: () => () => {} },
  });
  await waitFor(() =>
    expect(card(meal.mealId).props.accessibilityActions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'selectForExport' }),
      ]),
    ),
  );
  expect(card(missing.mealId).props.accessibilityActions).not.toEqual(
    expect.arrayContaining([
      expect.objectContaining({ name: 'selectForExport' }),
    ]),
  );
  await fireEvent(card(missing.mealId), 'longPress');
  current = false;
  await fireEvent(card(meal.mealId), 'longPress');
  expect(card(missing.mealId)).not.toBeSelected();
  expect(card(meal.mealId)).not.toBeSelected();
  expect(screen.queryByTestId('diet-export-execute')).toBeNull();
  expect(fixture.native.exportStampedPhotos).not.toHaveBeenCalled();
  expect(fixture.actions.push).not.toHaveBeenCalled();
});
