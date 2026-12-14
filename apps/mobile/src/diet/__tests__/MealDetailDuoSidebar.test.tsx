import { render, screen } from '@testing-library/react-native';
import { pageActionDescriptor } from '../../navigation/navigationActionDescriptor';
import type { NavigationRootLayout } from '../../navigation/navigationRootLayout';
import { useNavigationActionPlacement } from '../../navigation/useNavigationActionPlacement';
import { confirmMealDeletion } from '../dietPrompts';
import { MealDetailRoute } from '../MealDetailRoute';
import { mealPhotoNative } from '../mealPhotoNative';
import {
  duo,
  DuoHost,
  pressRail,
  railActions,
  railIds,
  renderDietPageActions,
  saveDuoMeal,
} from '../testSupport/dietDuoSupport';
import { dietScreenFixture } from '../testSupport/dietScreenSupport';

/** #3246: Duo 식사 상세 uses the shared meal page dock, never duplicate body actions. */
jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: jest.fn(),
}));
jest.mock('../../navigation/useNavigationActionPlacement', () => ({
  useNavigationActionPlacement: jest.fn(() => 'contextual'),
}));
jest.mock('../dietPrompts', () => ({
  chooseAddPhotoSource: jest.fn(async () => 'album'),
  askForAnotherShot: jest.fn(async () => false),
  explainCameraDenied: jest.fn(async () => false),
  confirmMealDeletion: jest.fn(async () => true),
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
  jest.mocked(useNavigationActionPlacement).mockReturnValue('contextual');
});

afterEach(() => {
  fixture.close();
  jest.useRealTimers();
});

describe('식사 상세', () => {
  async function renderDetail(
    layout: NavigationRootLayout = duo,
    renderButtons = false,
  ) {
    const mealId = await saveDuoMeal(fixture);
    fixture.session.update({ openMealId: mealId });
    await render(
      <DuoHost
        fixture={fixture}
        layout={layout}
        renderActions={renderButtons ? renderDietPageActions : undefined}
      >
        <MealDetailRoute actions={fixture.actions} />
      </DuoHost>,
    );
    await screen.findByTestId('diet-meal-photos');
    return mealId;
  }

  test.each(['left', 'right', 'compact'] as const)(
    '%s uses one hinted delete button and retains the unhinted export',
    async mode => {
      const layout: NavigationRootLayout =
        mode === 'compact'
          ? { placement: 'bottom', reservedRightWidth: 0 }
          : { ...duo, railSide: mode };
      await renderDetail(layout, true);
      const hint = '확인 창을 연 뒤 이 식사 기록을 삭제해요.';
      expect(railIds()).toEqual(['diet-meal-export', 'diet-meal-delete']);
      expect(pageActionDescriptor(railActions()[1]!, false)).toHaveProperty(
        'accessibilityHint',
        hint,
      );
      expect(pageActionDescriptor(railActions()[0]!, false)).not.toHaveProperty(
        'accessibilityHint',
      );
      expect(screen.getAllByTestId('diet-meal-delete')).toHaveLength(1);
      expect(screen.getByTestId('diet-meal-delete')).toHaveProp(
        'accessibilityHint',
        hint,
      );
    },
  );

  test('Duo docks a destructive bottom-anchored delete and hides the body button', async () => {
    await renderDetail();
    expect(railIds()).toEqual(['diet-meal-export', 'diet-meal-delete']);
    expect(railActions()[1]).toEqual(
      expect.objectContaining({
        testID: 'diet-meal-delete',
        systemImageName: 'trash',
        accessibilityLabel: '이 식사 삭제',
        destructive: true,
        railAnchor: 'bottom',
        disabled: false,
        busy: false,
      }),
    );
    expect(screen.queryByTestId('diet-meal-delete')).toBeNull();
  });

  test('rail delete confirms, deletes, starts undo and returns to the list', async () => {
    const mealId = await renderDetail();
    await pressRail('diet-meal-delete');
    expect(confirmMealDeletion).toHaveBeenCalled();
    expect(fixture.actions.onHome).toHaveBeenCalledTimes(1);
    expect(fixture.session.getState()).toEqual(
      expect.objectContaining({ openMealId: null, pendingUndoMealId: mealId }),
    );
  });

  test('declining the confirmation keeps the meal and the rail action', async () => {
    jest.mocked(confirmMealDeletion).mockResolvedValueOnce(false);
    const mealId = await renderDetail();
    await pressRail('diet-meal-delete');
    expect(fixture.actions.onHome).not.toHaveBeenCalled();
    expect(fixture.session.getState().pendingUndoMealId).toBeNull();
    expect(await fixture.repository.readMeal(mealId)).not.toBeNull();
    expect(railIds()).toEqual(['diet-meal-export', 'diet-meal-delete']);
  });

  test('a failed delete stays on the detail with the error and an enabled action', async () => {
    await renderDetail();
    jest
      .spyOn(fixture.repository, 'deleteMeal')
      .mockRejectedValueOnce(new Error('disk full'));
    await pressRail('diet-meal-delete');
    expect(fixture.actions.onHome).not.toHaveBeenCalled();
    expect(await screen.findByText('저장하지 못했어요.')).toBeVisible();
    expect(railActions()[1]).toEqual(
      expect.objectContaining({ disabled: false, busy: false }),
    );
  });

  test('a missing meal registers no rail action', async () => {
    fixture.session.update({ openMealId: null });
    await render(
      <DuoHost fixture={fixture} layout={duo}>
        <MealDetailRoute actions={fixture.actions} />
      </DuoHost>,
    );
    expect(screen.getByTestId('diet-meal-title')).toBeVisible();
    expect(railIds()).toEqual([]);
  });

  test.each([
    ['일반 iPhone', 'header', { placement: 'bottom', reservedRightWidth: 0 }],
    // Even a transient root layout transition uses the same action registration.
    ['일반 iPhone(오른쪽 레이아웃)', 'header', duo],
    [
      'Duo 하단 막대',
      'contextual',
      { placement: 'bottom', reservedRightWidth: 0 },
    ],
    ['Duo 왼쪽 분할', 'contextual', { ...duo, railSide: 'left' }],
    ['Duo 좁은 높이', 'contextual', { ...duo, windowHeight: 350 }],
  ] as const)(
    '%s registers both actions without body duplicates',
    async (_name, placement, layout) => {
      jest.mocked(useNavigationActionPlacement).mockReturnValue(placement);
      await renderDetail(layout as NavigationRootLayout);
      expect(railIds()).toEqual(['diet-meal-export', 'diet-meal-delete']);
      expect(screen.queryByTestId('diet-meal-delete')).toBeNull();
      expect(screen.queryByTestId('diet-meal-export')).toBeNull();
    },
  );

  test('Duo puts "내보내기" under Back, apart from the delete, and drops the body button', async () => {
    await renderDetail();
    expect(railActions()[0]).toEqual(
      expect.objectContaining({
        testID: 'diet-meal-export',
        systemImageName: 'square.and.arrow.up',
        accessibilityLabel: '이 식사 내보내기, 사진 1장',
        railAnchor: 'top',
      }),
    );
    expect(screen.queryByTestId('diet-meal-export')).toBeNull();
    await pressRail('diet-meal-export');
    expect(fixture.native.exportStampedPhotos).toHaveBeenCalledWith(
      expect.any(Array),
      'diet-meal-export',
    );
  });

  test('a short rail delegates both actions to the shared More or bottom dock', async () => {
    await renderDetail({ ...duo, windowHeight: 420 });
    expect(railIds()).toEqual(['diet-meal-export', 'diet-meal-delete']);
    expect(screen.queryByTestId('diet-meal-export')).toBeNull();
    expect(screen.queryByTestId('diet-meal-delete')).toBeNull();
  });
});
