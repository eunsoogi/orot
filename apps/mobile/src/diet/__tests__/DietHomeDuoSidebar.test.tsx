import { AccessibilityInfo } from 'react-native';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import { t } from '../../i18n';
import { pageActionDescriptor } from '../../navigation/navigationActionDescriptor';
import type { NavigationRootLayout } from '../../navigation/navigationRootLayout';
import { useNavigationActionPlacement } from '../../navigation/useNavigationActionPlacement';
import { DietHomeRoute } from '../DietHomeRoute';
import { DIET_UNDO_MS, startMealUndo } from '../dietUndo';
import { mealPhotoNative } from '../mealPhotoNative';
import {
  duo,
  DuoHost,
  pressRail,
  railActions,
  railIds,
  renderDuoPageActions,
  saveDuoMeal,
} from '../testSupport/dietDuoSupport';
import { dietScreenFixture } from '../testSupport/dietScreenSupport';

/** #3246: Duo 식단 목록 keeps "+" (and the six-second undo) on the right rail. */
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

describe('식단 목록', () => {
  test('Duo puts "+" in rail slot 0, drops the header "+" and keeps the empty-state add', async () => {
    await render(
      <DuoHost
        fixture={fixture}
        layout={duo}
        renderActions={renderDuoPageActions}
      >
        <DietHomeRoute actions={fixture.actions} />
      </DuoHost>,
    );
    await screen.findByTestId('diet-empty');
    expect(railIds()).toEqual(['diet-add', 'diet-export-select']);
    expect(railActions()[0]).toEqual(
      expect.objectContaining({
        testID: 'diet-add',
        systemImageName: 'plus',
        accessibilityLabel: '새 식단 사진 추가',
        emphasis: 'primary',
        navigationPriority: 'primary',
      }),
    );
    const [add, exportAction] = railActions();
    const hint = '카메라로 찍거나 앨범에서 사진을 골라요.';
    expect(pageActionDescriptor(add!, false)).toHaveProperty(
      'accessibilityHint',
      hint,
    );
    expect(pageActionDescriptor(exportAction!, false)).toHaveProperty(
      'accessibilityHint',
      t('diet.export.selectHint'),
    );
    expect(screen.getAllByTestId('diet-add')).toHaveLength(1);
    expect(screen.getByTestId('diet-add')).toHaveProp(
      'accessibilityHint',
      hint,
    );
    expect(screen.getByTestId('diet-empty-add')).toBeVisible();
  });

  test('the six-second undo leads the rail, takes focus without an announcement, then "+" returns to slot 0', async () => {
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'queueMicrotask'] });
    const announce = jest
      .spyOn(AccessibilityInfo, 'announceForAccessibility')
      .mockImplementation(() => {});
    announce.mockClear();
    const focus = jest
      .spyOn(AccessibilityInfo, 'sendAccessibilityEvent')
      .mockImplementation(() => {});
    const mealId = await saveDuoMeal(fixture);
    await render(
      <DuoHost fixture={fixture} layout={duo}>
        <DietHomeRoute actions={fixture.actions} />
      </DuoHost>,
    );
    await screen.findByTestId('diet-meals');
    await act(async () =>
      startMealUndo(fixture.session, fixture.repository, mealId),
    );
    await screen.findByTestId('diet-undo-bar');
    expect(railIds()).toEqual([
      'diet-undo-delete',
      'diet-add',
      'diet-export-select',
    ]);
    expect(announce).not.toHaveBeenCalled();
    expect(focus.mock.lastCall?.[0]).toMatchObject({
      props: expect.objectContaining({ testID: 'diet-undo' }),
    });
    await act(async () => {
      jest.advanceTimersByTime(DIET_UNDO_MS);
    });
    await waitFor(() =>
      expect(railIds()).toEqual(['diet-add', 'diet-export-select']),
    );
    announce.mockRestore();
    focus.mockRestore();
  });

  test('rail undo restores the meal', async () => {
    const mealId = await saveDuoMeal(fixture);
    await render(
      <DuoHost fixture={fixture} layout={duo}>
        <DietHomeRoute actions={fixture.actions} />
      </DuoHost>,
    );
    await screen.findByTestId('diet-meals');
    await act(async () =>
      startMealUndo(fixture.session, fixture.repository, mealId),
    );
    await pressRail('diet-undo-delete');
    await waitFor(() =>
      expect(railIds()).toEqual(['diet-add', 'diet-export-select']),
    );
    expect(await fixture.repository.readMeal(mealId)).not.toBeNull();
  });

  test('a short rail keeps undo direct and returns "+" to the header', async () => {
    const mealId = await saveDuoMeal(fixture);
    // Below the 214pt root tabs, 540pt leaves one 60pt slot (two need 572pt).
    await render(
      <DuoHost fixture={fixture} layout={{ ...duo, windowHeight: 540 }}>
        <DietHomeRoute actions={fixture.actions} />
      </DuoHost>,
    );
    await screen.findByTestId('diet-meals');
    expect(railIds()).toEqual(['diet-add']);
    await act(async () =>
      startMealUndo(fixture.session, fixture.repository, mealId),
    );
    await screen.findByTestId('diet-undo-bar');
    expect(railIds()).toEqual(['diet-undo-delete']);
    expect(screen.getByTestId('diet-add')).toBeVisible();
  });

  test.each([
    ['일반 iPhone', 'header', { placement: 'bottom', reservedRightWidth: 0 }],
    // Without the hinge the screen keeps body controls even if the layout reports a right rail.
    ['일반 iPhone(오른쪽 레이아웃)', 'header', duo],
    [
      'Duo 하단 막대',
      'contextual',
      { placement: 'bottom', reservedRightWidth: 0 },
    ],
    ['Duo 왼쪽 분할', 'contextual', { ...duo, railSide: 'left' }],
    ['Duo 좁은 높이', 'contextual', { ...duo, windowHeight: 500 }],
  ] as const)(
    '%s keeps the header "+" and only the bar undo',
    async (_name, placement, layout) => {
      jest.mocked(useNavigationActionPlacement).mockReturnValue(placement);
      const mealId = await saveDuoMeal(fixture);
      await render(
        <DuoHost fixture={fixture} layout={layout as NavigationRootLayout}>
          <DietHomeRoute actions={fixture.actions} />
        </DuoHost>,
      );
      await screen.findByTestId('diet-meals');
      expect(screen.getByTestId('diet-add')).toBeVisible();
      expect(railIds()).toEqual([]);
      await act(async () =>
        startMealUndo(fixture.session, fixture.repository, mealId),
      );
      await screen.findByTestId('diet-undo-bar');
      expect(railIds()).toEqual(['diet-undo-delete']);
    },
  );
});
