import { act, render, screen, waitFor } from '@testing-library/react-native';
import type { NavigationContainerRefWithCurrent } from '@react-navigation/native';
import { AccessibilityInfo } from 'react-native';
import {
  createNativeRemovalView,
  NativeRemovalViewContext,
} from '../../navigation/navigationNativeRemovalView';
import type { NativeRouteParamList } from '../../navigation/nativeRouteRegistry';
import { useNativeRouteRemoval } from '../../navigation/useNativeRouteRemoval';
import { DietHomeRoute } from '../DietHomeRoute';
import { startMealUndo } from '../dietUndo';
import { useDietUndoRemovalFocus } from '../dietUndoRemovalFocus';
import { mealPhotoNative } from '../mealPhotoNative';
import { saveDuoMeal } from '../testSupport/dietDuoSupport';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';
import { FakeStackScreen } from '../testSupport/fakeStackScreen';

/**
 * #3412: after a meal is deleted on its detail, the home's `focus` event arrives as the
 * pop starts. The Undo button must wait until the native stack matches the routes and
 * the deleted detail's own transition has ended, not just the stack list. Synthetic.
 */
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

const home = { key: 'home-instance', name: 'diet' };
const detail = { key: 'deleted-detail', name: 'diet-meal' };
let fixture: Awaited<ReturnType<typeof dietScreenFixture>>;
let focus: jest.SpyInstance;

beforeEach(async () => {
  fixture = await dietScreenFixture('2026-12-07');
  jest.mocked(mealPhotoNative).mockReturnValue(fixture.native);
  focus = jest
    .spyOn(AccessibilityInfo, 'sendAccessibilityEvent')
    .mockImplementation(() => {});
});

afterEach(() => {
  fixture.close();
  focus.mockRestore();
});

test('the Undo button waits for its own detail transition to end, not the matching stack list', async () => {
  const mealId = await saveDuoMeal(fixture);
  const view = createNativeRemovalView();
  const native = { keys: [home.key, detail.key] };
  const navigationRef = {
    getRootState: () => ({
      routes: native.keys.map(routeKey => ({ params: { routeKey } })),
    }),
    dispatch: jest.fn(),
  } as unknown as NavigationContainerRefWithCurrent<NativeRouteParamList>;
  let removal!: ReturnType<typeof useNativeRouteRemoval<string>>;
  let arm!: ReturnType<typeof useDietUndoRemovalFocus>;
  function NativeStack({ popped }: { readonly popped: boolean }) {
    removal = useNativeRouteRemoval({
      navigationRef,
      routes: popped ? [home] : [home, detail],
      ready: true,
      nativeRevision: Number(popped),
      reduceMotion: false,
      onNativeRouteRemovalComplete: view.complete,
    });
    arm = useDietUndoRemovalFocus();
    return null;
  }
  const draw = (popped: boolean) => (
    <DietProviders repository={fixture.repository} session={fixture.session}>
      <NativeRemovalViewContext.Provider value={view}>
        <FakeStackScreen onTop={popped}>
          <NativeStack popped={popped} />
          <DietHomeRoute actions={fixture.actions} />
        </FakeStackScreen>
      </NativeRemovalViewContext.Provider>
    </DietProviders>
  );
  const root = await render(draw(false));
  await screen.findByTestId(`diet-meal-card-${mealId}`, {
    includeHiddenElements: true,
  });
  focus.mockClear();
  // Deleted on its detail: the offer starts while the detail still covers the home.
  await fixture.repository.deleteMeal(mealId, '2026-12-07T06:00:00.000Z');
  await act(async () => {
    arm(fixture.session, detail.key, mealId);
    startMealUndo(fixture.session, fixture.repository, mealId);
  });
  await screen.findByTestId('diet-undo-bar', { includeHiddenElements: true });
  // The pop starts: the home is on top and the logical and native lists match.
  await root.rerender(draw(true));
  await act(async () =>
    removal.trackRemovedRoutes(native.keys, [home.key, detail.key]),
  );
  native.keys = [home.key];
  await act(async () => removal.trackRemovedRoutes(native.keys, [home.key]));
  await act(async () => undefined);
  expect(focus).not.toHaveBeenCalled();
  // Another screen's transition end does not release this deletion.
  await act(async () =>
    removal.markNativeTransitionComplete('another-detail', true),
  );
  expect(focus).not.toHaveBeenCalled();
  await act(async () => removal.markNativeTransitionComplete(detail.key, true));
  await waitFor(() => expect(focus).toHaveBeenCalledTimes(1));
  expect(focus.mock.lastCall?.[0]).toMatchObject({
    props: expect.objectContaining({ testID: 'diet-undo' }),
  });
  await root.unmount();
});
