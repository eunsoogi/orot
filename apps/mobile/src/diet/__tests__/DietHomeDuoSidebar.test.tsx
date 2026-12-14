import { AccessibilityInfo } from 'react-native';
import { act, render, screen, waitFor } from '@testing-library/react-native';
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
  renderDietPageActions,
  saveDuoMeal,
} from '../testSupport/dietDuoSupport';
import { dietScreenFixture } from '../testSupport/dietScreenSupport';

/** #3246: Duo 식단 목록 keeps "+" and undo on the measured side rail. */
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

async function deleteAndOfferUndo(mealId: string) {
  await act(async () => {
    await fixture.repository.deleteMeal(mealId, new Date().toISOString());
    startMealUndo(fixture.session, fixture.repository, mealId);
  });
}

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
  test.each(['left', 'right'] as const)(
    'Duo puts "+" in the %s rail, drops the header "+" and keeps the empty-state add',
    async side => {
      await render(
        <DuoHost
          fixture={fixture}
          layout={{ ...duo, railSide: side }}
          renderActions={renderDietPageActions}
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
      expect(screen.getAllByTestId('diet-add')).toHaveLength(1);
      expect(screen.getByTestId('diet-add')).toHaveProp(
        'accessibilityHint',
        '카메라로 찍거나 앨범에서 사진을 골라요.',
      );
      expect(screen.getByTestId('diet-empty-add')).toBeVisible();
    },
  );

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
    await deleteAndOfferUndo(mealId);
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
      jest.advanceTimersByTime(DIET_UNDO_MS - 1);
    });
    expect(railIds()[0]).toBe('diet-undo-delete');
    expect(fixture.native.commitPhotoDeletion).not.toHaveBeenCalled();
    await act(async () => {
      jest.advanceTimersByTime(1);
    });
    await waitFor(() =>
      expect(railIds()).toEqual(['diet-add', 'diet-export-select']),
    );
    expect(fixture.native.commitPhotoDeletion).toHaveBeenCalledTimes(1);
    expect(fixture.hidden.size).toBe(0);
    expect(await fixture.repository.readMeal(mealId)).toBeNull();
    announce.mockRestore();
    focus.mockRestore();
  });

  test('rail undo restores the deleted meal and its staged photo', async () => {
    const mealId = await saveDuoMeal(fixture);
    await render(
      <DuoHost fixture={fixture} layout={duo}>
        <DietHomeRoute actions={fixture.actions} />
      </DuoHost>,
    );
    await screen.findByTestId('diet-meals');
    const stored = await fixture.repository.readMeal(mealId);
    const photoIds = stored?.photos.map(photo => photo.id) ?? [];
    expect(photoIds).toHaveLength(1);
    await deleteAndOfferUndo(mealId);
    expect(await fixture.repository.readMeal(mealId)).toBeNull();
    expect([...fixture.hidden]).toEqual(photoIds);
    expect(fixture.files.size).toBe(0);

    await pressRail('diet-undo-delete');
    await waitFor(() =>
      expect(railIds()).toEqual(['diet-add', 'diet-export-select']),
    );
    expect(await fixture.repository.readMeal(mealId)).toEqual(stored);
    expect(fixture.native.restorePhotoDeletion).toHaveBeenCalledTimes(1);
    expect(fixture.native.restorePhotoDeletion).toHaveBeenCalledWith(photoIds);
    expect(fixture.hidden.size).toBe(0);
    expect([...fixture.files]).toEqual(photoIds);
  });

  test('a short rail keeps undo first for the common overflow without a duplicate header', async () => {
    const mealId = await saveDuoMeal(fixture);
    // Below the 214pt root tabs, 540pt leaves one 60pt slot (two need 572pt).
    await render(
      <DuoHost fixture={fixture} layout={{ ...duo, windowHeight: 540 }}>
        <DietHomeRoute actions={fixture.actions} />
      </DuoHost>,
    );
    await screen.findByTestId('diet-meals');
    expect(railIds()).toEqual(['diet-add', 'diet-export-select']);
    await act(async () =>
      startMealUndo(fixture.session, fixture.repository, mealId),
    );
    await screen.findByTestId('diet-undo-bar');
    expect(railIds()).toEqual([
      'diet-undo-delete',
      'diet-add',
      'diet-export-select',
    ]);
    expect(screen.queryByTestId('diet-add')).toBeNull();
  });

  test('a folded Duo keeps actions registered for the common bottom surface', async () => {
    await render(
      <DuoHost
        fixture={fixture}
        layout={{ placement: 'bottom', reservedRightWidth: 0 }}
      >
        <DietHomeRoute actions={fixture.actions} />
      </DuoHost>,
    );
    await screen.findByTestId('diet-empty');
    expect(railIds()).toEqual(['diet-add', 'diet-export-select']);
    expect(screen.queryByTestId('diet-add')).toBeNull();
  });

  test.each([
    ['일반 iPhone', 'header', { placement: 'bottom', reservedRightWidth: 0 }],
    // Without the hinge the screen keeps body controls even if the layout reports a right rail.
    ['일반 iPhone(오른쪽 레이아웃)', 'header', duo],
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
