import '../../../test-support/mocks/navigationLeaveRegistration';
import '../testSupport/mockMealPhotoNative';
import '../testSupport/mockMealSessionDate';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { installDisplayTransitions } from '../../../test-support/displayTransitions';
import { mockMeasureInWindow } from '../../../test-support/measureInWindow';
import { DietHomeScreen } from '../testSupport/dietHomeScreen';
import { startMealUndo } from '../dietUndo';
import { mealPhotoNative } from '../mealPhotoNative';
import { withMealPhotoStamps } from '../stampedDietRepository';
import { saveExportMeal } from '../testSupport/dietExportSupport';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';

const exerciseTransitions = installDisplayTransitions();
let fixture: Awaited<ReturnType<typeof dietScreenFixture>>;
let ids: string[];

beforeEach(async () => {
  fixture = await dietScreenFixture('2026-12-07');
  jest.mocked(mealPhotoNative).mockReturnValue(fixture.native);
  jest
    .spyOn(jest.requireActual('react-native'), 'useWindowDimensions')
    .mockReturnValue({ width: 920, height: 680, fontScale: 1, scale: 3 });
  ids = [];
  for (const time of ['00:00', '03:00', '06:00', '09:00'])
    ids.push(
      (await saveExportMeal(fixture, `2026-12-07T${time}:00.000Z`, 1)).mealId,
    );
});
afterEach(() => {
  fixture.close();
  jest.restoreAllMocks();
});

const card = (id: string) => screen.getByTestId(`diet-meal-card-${id}`);
const cells = () => screen.getAllByTestId('diet-meal-grid-cell');
const cardOrder = () =>
  within(screen.getByTestId('diet-meals'))
    .getAllByRole('button')
    .map(({ props }) => props.testID.replace('diet-meal-card-', ''));

async function renderPacked(repository = fixture.repository) {
  await render(
    <DietProviders repository={repository} session={fixture.session}>
      <DietHomeScreen actions={fixture.actions} />
    </DietProviders>,
  );
  await screen.findByTestId(`diet-meal-card-${ids[3]}`);
}
/** Report the layouts native sends for a new or changed grid. */
async function measureGrid(heights: readonly number[]) {
  await fireEvent(screen.getByTestId('diet-meals'), 'layout', {
    nativeEvent: { layout: { width: 800 } },
  });
  for (const [index, height] of heights.entries())
    await fireEvent(cells()[index]!, 'layout', {
      nativeEvent: { layout: { x: 0, y: 0, width: 392, height } },
    });
}

test('packed cards still open, select, delete and undo in saved order', async () => {
  await renderPacked();
  await measureGrid([500, 200, 150, 100]);
  expect(cells()[2]).toHaveStyle({ start: 408, top: 216 });
  await waitFor(() => expect(card(ids[2]!)).toBeEnabled());
  await fireEvent.press(card(ids[2]!));
  expect(fixture.session.getState().openMealId).toBe(ids[2]);
  expect(fixture.actions.push).toHaveBeenCalledWith('diet-meal');

  await act(async () => {
    await fixture.repository.deleteMeal(ids[1]!, '2026-12-07T10:00:00.000Z');
    startMealUndo(fixture.session, fixture.repository, ids[1]!);
  });
  await waitFor(() => expect(cardOrder()).toEqual([ids[0], ids[2], ids[3]]));
  await measureGrid([500, 150, 100]);
  expect(cells()[1]).toHaveStyle({ start: 408, top: 0 });
  await fireEvent.press(screen.getByTestId('diet-undo'));
  await waitFor(() => expect(cardOrder()).toEqual(ids));
  await measureGrid([500, 200, 150, 100]);
  expect(cells()[2]).toHaveStyle({ start: 408, top: 216 });

  fixture.actions.push.mockClear();
  await fireEvent.press(screen.getByTestId('diet-export-select'));
  await screen.findByTestId('diet-export-cancel');
  await fireEvent.press(card(ids[3]!));
  expect(card(ids[3]!)).toBeSelected();
  expect(card(ids[2]!)).not.toBeSelected();
  expect(screen.getByTestId('diet-export-execute')).toHaveAccessibleName(
    /식사 1개, 사진 1장 내보내기/,
  );
  expect(fixture.actions.push).not.toHaveBeenCalled();
});

test('packed Diet home keeps its cards and places through app and lock transitions', async () => {
  await renderPacked();
  await measureGrid([500, 200, 150, 100]);
  const read = jest.spyOn(fixture.repository, 'loadDay');
  await exerciseTransitions(() => {
    expect(cardOrder()).toEqual(ids);
    expect(cells()[2]).toHaveStyle({ start: 408, top: 216 });
    expect(cells()[3]).toHaveStyle({ start: 408, top: 382 });
  });
  expect(read).not.toHaveBeenCalled();
});

test('prepares a photo that packing moves into view without a scroll', async () => {
  // Every photo starts below the fold; only packing brings the third one up.
  let packed = false;
  const measured = mockMeasureInWindow(callback =>
    callback(20, packed ? 300 : 900, 392, 294),
  );
  await renderPacked(withMealPhotoStamps(fixture.repository, fixture.native));
  await act(
    () => new Promise<void>(resolve => requestAnimationFrame(() => resolve())),
  );
  expect(measured).toHaveBeenCalled();
  expect(fixture.native.prepareCardStamps).not.toHaveBeenCalled();
  packed = true;
  await measureGrid([500, 200, 150, 100]);
  await waitFor(() =>
    expect(fixture.native.prepareCardStamps).toHaveBeenCalled(),
  );
});
