import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { t } from '../../i18n';
import { DietHomeRoute } from '../DietHomeRoute';
import { startMealUndo } from '../dietUndo';
import { mealPhotoNative } from '../mealPhotoNative';
import {
  duo,
  DuoHost,
  pressRail,
  railActions,
  railIds,
  saveDuoMeal,
} from '../testSupport/dietDuoSupport';
import { saveExportMeal } from '../testSupport/dietExportSupport';
import { dietScreenFixture } from '../testSupport/dietScreenSupport';

/** #3250 with #3246: Duo 식단 목록 export on the right rail, beside "+" and the undo. */
jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: jest.fn(),
}));
jest.mock('../../navigation/useNavigationActionPlacement', () => ({
  useNavigationActionPlacement: jest.fn(() => 'contextual'),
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

afterEach(() => fixture.close());

describe('식단 목록 내보내기', () => {
  test('with two slots the undo leads, "내보내기" gives way and returns to the header', async () => {
    const mealId = await saveDuoMeal(fixture);
    await saveExportMeal(fixture, '2026-12-07T05:00:00.000Z', 1);
    await render(
      <DuoHost fixture={fixture} layout={{ ...duo, windowHeight: 572 }}>
        <DietHomeRoute actions={fixture.actions} />
      </DuoHost>,
    );
    await screen.findByTestId('diet-meals');
    expect(railIds()).toEqual(['diet-add', 'diet-export-select']);
    // #3317: "내보내기" keeps the header button's hint; "+" has none, as before.
    expect(railActions().map(action => action.accessibilityHint)).toEqual([
      undefined,
      t('diet.export.selectHint'),
    ]);
    expect(screen.queryByTestId('diet-export-select')).toBeNull();
    await act(async () =>
      startMealUndo(fixture.session, fixture.repository, mealId),
    );
    await screen.findByTestId('diet-undo-bar');
    expect(railIds()).toEqual(['diet-undo-delete', 'diet-add']);
    expect(screen.getByTestId('diet-export-select')).toBeVisible();
  });

  test('three selection slots place Export, Delete and Cancel on the rail', async () => {
    const kept = await saveExportMeal(fixture, '2026-12-07T05:00:00.000Z', 2);
    await render(
      <DuoHost fixture={fixture} layout={duo}>
        <DietHomeRoute actions={fixture.actions} />
      </DuoHost>,
    );
    await screen.findByTestId('diet-meals');
    await waitFor(() =>
      expect(
        railActions().find(action => action.id === 'diet-export-select')
          ?.disabled,
      ).toBe(false),
    );
    await pressRail('diet-export-select');
    await screen.findByTestId('diet-selection-bar');
    expect(railIds()).toEqual([
      'diet-export-execute',
      'diet-export-delete',
      'diet-export-cancel',
    ]);
    expect(screen.queryByTestId('diet-export-execute')).toBeNull();
    // Keep the existing Export and Cancel hints across placements.
    expect(railActions().map(action => action.accessibilityHint)).toEqual([
      t('diet.export.executeHint'),
      undefined,
      t('diet.export.cancelHint'),
    ]);
    await fireEvent.press(screen.getByTestId(`diet-meal-card-${kept.mealId}`));
    expect(railActions()[0]).toEqual(
      expect.objectContaining({
        accessibilityLabel: '식사 1개, 사진 2장 내보내기',
        disabled: false,
      }),
    );
    await pressRail('diet-export-execute');
    expect(fixture.native.exportStampedPhotos).toHaveBeenCalledWith(
      expect.any(Array),
      'diet-export-execute',
    );
    await waitFor(() =>
      expect(railIds()).toEqual(['diet-add', 'diet-export-select']),
    );
  });

  test('two rail slots keep Export and Delete, and pending undo retains the single Delete slot', async () => {
    const mealId = await saveDuoMeal(fixture);
    await saveExportMeal(fixture, '2026-12-07T05:00:00.000Z', 1);
    await render(
      <DuoHost fixture={fixture} layout={{ ...duo, windowHeight: 572 }}>
        <DietHomeRoute actions={fixture.actions} />
      </DuoHost>,
    );
    await screen.findByTestId('diet-meals');
    await pressRail('diet-export-select');
    await screen.findByTestId('diet-selection-bar');
    expect(railIds()).toEqual(['diet-export-execute', 'diet-export-delete']);
    expect(
      railActions().find(action => action.id === 'diet-export-delete')
        ?.disabled,
    ).toBe(true);
    expect(screen.queryByTestId('diet-export-delete')).toBeNull();
    expect(screen.getByTestId('diet-export-cancel')).toBeVisible();
    await act(async () =>
      startMealUndo(fixture.session, fixture.repository, mealId),
    );
    await screen.findByTestId('diet-undo-bar');
    expect(railIds()).toEqual(['diet-undo-delete', 'diet-export-delete']);
    expect(screen.getByTestId('diet-export-execute')).toBeVisible();
    expect(screen.getByTestId('diet-export-cancel')).toBeVisible();
    expect(screen.queryByTestId('diet-export-delete')).toBeNull();
    await fireEvent.press(screen.getByTestId('diet-export-cancel'));
    expect(screen.queryByTestId('diet-selection-bar')).toBeNull();
    expect(fixture.session.getState().pendingUndoMealId).toBe(mealId);
  });
});
