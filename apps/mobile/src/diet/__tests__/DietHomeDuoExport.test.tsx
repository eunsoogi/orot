import '../../../test-support/mocks/navigationLeaveRegistration';
import '../testSupport/mockMealPhotoNative';
import '../testSupport/mockMealSessionDate';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { t } from '../../i18n';
import { NavigationActionBar } from '../../navigation/NavigationActionBar';
import { createNavigationController } from '../../navigation/navigationController';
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
jest.mock('../../navigation/useNavigationActionPlacement', () => ({
  useNavigationActionPlacement: jest.fn(() => 'contextual'),
}));
jest.mock('../dietExportAcknowledgement', () => ({
  acknowledgeMealExport: jest.fn(async () => true),
}));

let fixture: Awaited<ReturnType<typeof dietScreenFixture>>;

beforeEach(async () => {
  fixture = await dietScreenFixture('2026-12-07');
  jest.mocked(mealPhotoNative).mockReturnValue(fixture.native);
});

afterEach(() => fixture.close());

describe('식단 목록 내보내기', () => {
  test('with two slots undo leads the registered actions and export stays in the common dock', async () => {
    const mealId = await saveDuoMeal(fixture);
    await saveExportMeal(fixture, '2026-12-07T05:00:00.000Z', 1);
    await render(
      <DuoHost fixture={fixture} layout={{ ...duo, windowHeight: 572 }}>
        <DietHomeRoute actions={fixture.actions} />
      </DuoHost>,
    );
    await screen.findByTestId('diet-meals');
    expect(railIds()).toEqual(['diet-add', 'diet-export-select']);
    // Keep the existing export hint beside the photo action.
    expect(railActions().map(action => action.accessibilityHint)).toEqual([
      t('diet.addPhotoHint'),
      '내보낼 식사를 고를 수 있어요.',
    ]);
    expect(screen.queryByTestId('diet-export-select')).toBeNull();
    await act(async () =>
      startMealUndo(fixture.session, fixture.repository, mealId),
    );
    await screen.findByTestId('diet-undo-bar');
    expect(railIds()).toEqual([
      'diet-undo-delete',
      'diet-add',
      'diet-export-select',
    ]);
    expect(screen.queryByTestId('diet-export-select')).toBeNull();
  });

  test('three selection slots place Delete, Export and Cancel on the rail', async () => {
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
    await waitFor(() => expect(railIds()).toContain('diet-export-cancel'));
    expect(railIds()).toEqual([
      'diet-export-cancel',
      'diet-export-execute',
      'diet-export-delete',
    ]);
    expect(screen.queryByTestId('diet-export-execute')).toBeNull();
    // Keep the existing Export and Cancel hints across placements.
    expect(railActions().map(action => action.accessibilityHint)).toEqual([
      '고른 식사를 해제하고 선택을 마쳐요.',
      '식사 시각을 새긴 사진을 공유할 앱을 골라요.',
      undefined,
    ]);
    await fireEvent.press(screen.getByTestId(`diet-meal-card-${kept.mealId}`));
    expect(railActions()[1]).toEqual(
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

  test('selection on a short rail keeps Close, Share and Delete in one order', async () => {
    const mealId = await saveDuoMeal(fixture);
    await saveExportMeal(fixture, '2026-12-07T05:00:00.000Z', 1);
    await render(
      <DuoHost fixture={fixture} layout={{ ...duo, windowHeight: 572 }}>
        <DietHomeRoute actions={fixture.actions} />
      </DuoHost>,
    );
    await screen.findByTestId('diet-meals');
    await pressRail('diet-export-select');
    expect(railIds()).toEqual([
      'diet-export-cancel',
      'diet-export-execute',
      'diet-export-delete',
    ]);
    expect(
      railActions().find(action => action.id === 'diet-export-delete')
        ?.disabled,
    ).toBe(true);
    expect(screen.queryByTestId('diet-export-cancel')).toBeNull();
    await act(async () =>
      startMealUndo(fixture.session, fixture.repository, mealId),
    );
    await screen.findByTestId('diet-undo-bar');
    expect(railIds()).toEqual([
      'diet-export-cancel',
      'diet-export-execute',
      'diet-export-delete',
      'diet-undo-delete',
    ]);
    // A bottom row shows primary actions first, which would move Delete.
    expect(
      railActions().map(action => action.navigationPriority),
    ).not.toContain('primary');
    expect(screen.queryByTestId('diet-export-execute')).toBeNull();
    await pressRail('diet-export-cancel');
    expect(railIds()).not.toContain('diet-export-cancel');
    expect(fixture.session.getState().pendingUndoMealId).toBe(mealId);
  });
});

test.each(['left', 'right'] as const)(
  'renders %s Duo actions in the common dock and keeps undo through resize',
  async railSide => {
    const undoMeal = await saveDuoMeal(fixture);
    const selected = await saveExportMeal(
      fixture,
      '2026-12-07T05:00:00.000Z',
      1,
    );
    const controller = createNavigationController<'diet'>('diet');
    const page = (windowHeight: number) => (
      <DuoHost
        fixture={fixture}
        layout={{ ...duo, railSide, windowHeight }}
        renderActions={actions => (
          <NavigationActionBar
            controller={controller}
            rootTabs={{ activeTab: 'diet', onSelect: jest.fn() }}
            pageActions={actions}
            safeAreaHandledByParent
          />
        )}
      >
        <DietHomeRoute actions={fixture.actions} />
      </DuoHost>
    );
    const view = await render(page(572));
    await screen.findByTestId('diet-meals');
    expect(screen.queryByTestId('diet-export-select')).not.toBeNull();
    const dock = () => screen.getByTestId('navigation-page-action-surface');
    expect(dock().props.actions).toContainEqual(
      expect.objectContaining({
        id: 'page:diet-add',
        accessibilityHint: '카메라로 찍거나 앨범에서 사진을 골라요.',
      }),
    );
    await pressRail('diet-export-select');
    expect(dock().props.layoutMode).toBe(railSide);
    expect(dock().props.actions).toEqual([
      expect.objectContaining({
        id: 'page:diet-export-cancel',
        disabled: false,
      }),
      expect.objectContaining({ id: 'page:overflow' }),
    ]);
    expect(
      railActions().find(action => action.id === 'diet-export-delete')
        ?.disabled,
    ).toBe(true);
    await fireEvent.press(
      screen.getByTestId(`diet-meal-card-${selected.mealId}`),
    );
    expect(dock().props.actions[0].id).toBe('page:diet-export-cancel');
    expect(
      railActions().find(action => action.id === 'diet-export-delete')
        ?.disabled,
    ).toBe(false);
    await act(async () => {
      await fixture.repository.deleteMeal(undoMeal, new Date().toISOString());
      startMealUndo(fixture.session, fixture.repository, undoMeal);
    });
    await view.rerender(page(512));
    expect(dock().props.layoutMode).toBe(railSide);
    expect(railIds()).toEqual([
      'diet-export-cancel',
      'diet-export-execute',
      'diet-export-delete',
      'diet-undo-delete',
    ]);
    expect(dock().props.actions.map((item: { id: string }) => item.id)).toEqual(
      ['page:overflow'],
    );
    expect(screen.getByTestId('diet-undo')).toBeVisible();
    expect(screen.queryByTestId('diet-export-execute')).toBeNull();
    await fireEvent.press(screen.getByTestId('diet-undo'));
    await waitFor(async () =>
      expect(await fixture.repository.readMeal(undoMeal)).not.toBeNull(),
    );
  },
);
