import '../../../test-support/mocks/navigationLeaveRegistration';
import '../testSupport/mockMealPhotoNative';
import '../testSupport/mockMealPrompts';
import '../testSupport/mockMealSessionDate';
import { AccessibilityInfo } from 'react-native';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import type { NavigationRootLayout } from '../../navigation/navigationRootLayout';
import { useNavigationActionPlacement } from '../../navigation/useNavigationActionPlacement';
import { DietHomeRoute } from '../DietHomeRoute';
import { mealPhotoNative } from '../mealPhotoNative';
import {
  duo,
  DuoHost,
  railActions,
  railIds,
  renderDietPageActions,
  saveDuoMeal,
} from '../testSupport/dietDuoSupport';
import { dietScreenFixture } from '../testSupport/dietScreenSupport';

/** Duo 식단 목록 keeps "+" on the measured side rail. */
jest.mock('../../navigation/useNavigationActionPlacement', () => ({
  useNavigationActionPlacement: jest.fn(() => 'contextual'),
}));

let fixture: Awaited<ReturnType<typeof dietScreenFixture>>;

async function deleteStoredMeal(mealId: string) {
  await act(async () => {
    await fixture.repository.deleteMeal(mealId, new Date().toISOString());
    fixture.session.changed({
      deletionNotice: {
        date: fixture.session.getState().date,
        selectionEnded: false,
      },
    });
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
          emphasis: 'secondary',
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

  test('a permanent deletion keeps the rail actions and focuses the home title', async () => {
    const announce = jest
      .spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions')
      .mockImplementation(() => {});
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
    const photoIds = (await fixture.repository.readMeal(mealId))!.photos.map(
      photo => photo.id,
    );
    expect(photoIds).toHaveLength(1);
    await deleteStoredMeal(mealId);
    await screen.findByTestId('diet-empty');
    expect(railIds()).toEqual(['diet-add', 'diet-export-select']);
    expect(await fixture.repository.readMeal(mealId)).toBeNull();
    expect(fixture.native.discardPhotos).toHaveBeenCalledWith(photoIds);
    expect(fixture.files.size).toBe(0);
    expect(fixture.hidden.size).toBe(0);
    await waitFor(() =>
      expect(announce).toHaveBeenCalledWith('식사를 지웠어요.', {
        queue: true,
      }),
    );
    expect(announce).toHaveBeenCalledTimes(1);
    expect(focus.mock.lastCall?.[0]).toMatchObject({
      props: expect.objectContaining({ testID: 'diet-title' }),
    });
    announce.mockRestore();
    focus.mockRestore();
  });

  test('a short rail registers Add and Export for common overflow without a duplicate header', async () => {
    await saveDuoMeal(fixture);
    // Below the 214pt root tabs, 540pt leaves one 60pt slot (two need 572pt).
    await render(
      <DuoHost fixture={fixture} layout={{ ...duo, windowHeight: 540 }}>
        <DietHomeRoute actions={fixture.actions} />
      </DuoHost>,
    );
    await screen.findByTestId('diet-meals');
    expect(railIds()).toEqual(['diet-add', 'diet-export-select']);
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
    // Without the hinge the shell still owns them, even if the layout reports a right rail.
    ['일반 iPhone(오른쪽 레이아웃)', 'header', duo],
  ] as const)(
    '%s leaves every button to the shared top line',
    async (_name, placement, layout) => {
      jest.mocked(useNavigationActionPlacement).mockReturnValue(placement);
      await saveDuoMeal(fixture);
      await render(
        <DuoHost fixture={fixture} layout={layout as NavigationRootLayout}>
          <DietHomeRoute actions={fixture.actions} />
        </DuoHost>,
      );
      await screen.findByTestId('diet-meals');
      expect(screen.queryByTestId('diet-add')).toBeNull();
      expect(railIds()).toEqual(['diet-add', 'diet-export-select']);
    },
  );
});
