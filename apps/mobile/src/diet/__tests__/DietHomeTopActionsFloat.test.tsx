import '../../../test-support/mocks/safeArea';
import '../testSupport/mockMealPhotoNative';
import '../testSupport/mockMealPrompts';
import '../testSupport/mockMealSessionDate';
import {
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import {
  expectNoBand,
  shellTopFrames,
} from '../../layout/testSupport/topActionFrames';
import {
  mountTopActionShell,
  type TopActionScale,
  type TopActionWindow,
} from '../../navigation/testSupport/topActionShell';
import { DietHomeRoute } from '../DietHomeRoute';
import { mealPhotoNative } from '../mealPhotoNative';
import { saveExportMeal } from '../testSupport/dietExportSupport';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';

const gear = 'navigation-tab-settings';
let fixture: Awaited<ReturnType<typeof dietScreenFixture>>;
beforeEach(async () => {
  fixture = await dietScreenFixture('2026-12-07');
  jest.mocked(mealPhotoNative).mockReturnValue(fixture.native);
});
afterEach(() => {
  fixture.close();
  jest.restoreAllMocks();
});

const mountDiet = (on: TopActionWindow, fontScale: TopActionScale) =>
  mountTopActionShell({
    on,
    fontScale,
    settings: true,
    titleID: 'diet-title',
    children: (
      <DietProviders repository={fixture.repository} session={fixture.session}>
        <DietHomeRoute actions={fixture.actions} />
      </DietProviders>
    ),
  });

// Before #4515 Export and Add were 8 pt below Settings with the smallest text on
// Duo: a 44 pt row was centred on 128 while the 28 pt title held Settings on 120.
test.each([
  ['iPhone 390', 1, [222, 274, 326], 82],
  ['iPhone 390', 0.823, [222, 274, 326], 75],
  ['iPhone 390', 3.571, [222, 274, 326], 121.75],
  ['iPhone 320', 1, [152, 204, 256], 82],
  ['Duo in portrait', 1, [501, 553, 605], 105],
  ['Duo in portrait', 0.823, [501, 553, 605], 98],
  ['Duo in portrait', 3.571, [501, 553, 605], 144.75],
] as const)(
  'Diet home on %s at text size %s keeps Export and Add on the line of Settings over the content',
  async (on, scale, [first, second, last], y) => {
    const { width, safe } = await mountDiet(on, scale);
    expect(shellTopFrames(width)).toEqual({
      'diet-add': [first, y, 44, 44],
      'diet-export-select': [second, y, 44, 44],
      [gear]: [last, y, 44, 44],
    });
    expectNoBand(safe.top);
    // The title scrolls with the page and leaves the buttons their room.
    const scroll = within(screen.getByTestId('top-action-scroll'));
    expect(scroll.getByTestId('diet-title')).toBeVisible();
    expect(scroll.queryByTestId('diet-add')).toBeNull();
    const { paddingEnd } = StyleSheet.flatten(
      scroll.getByTestId('diet-title').props.style,
    );
    expect(width - 20 - Number(paddingEnd)).toBe(first - 8);
  },
);

test('selecting meals swaps the buttons on the same line and Close brings the first ones back', async () => {
  const meal = await saveExportMeal(fixture, '2026-12-07T03:34:10.000Z', 1);
  const { width, safe } = await mountDiet('iPhone 390', 1);
  const card = await screen.findByTestId('diet-meal-card-' + meal.mealId);
  const before = shellTopFrames(width);
  await waitFor(() =>
    expect(screen.getByTestId('diet-export-select')).toBeEnabled(),
  );
  await fireEvent.press(screen.getByTestId('diet-export-select'));
  await screen.findByTestId('diet-export-cancel');
  await fireEvent.press(card);
  expect(shellTopFrames(width)).toEqual({
    'diet-export-cancel': [170, 82, 44, 44],
    'diet-export-execute': [222, 82, 44, 44],
    'diet-export-delete': [274, 82, 44, 44],
    [gear]: before[gear],
  });
  expectNoBand(safe.top);
  await fireEvent.press(screen.getByTestId('diet-export-cancel'));
  await screen.findByTestId('diet-export-select');
  expect(shellTopFrames(width)).toEqual(before);
});
