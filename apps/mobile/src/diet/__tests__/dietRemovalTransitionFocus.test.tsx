import '../../../test-support/mocks/navigationLeaveRegistration';
import '../testSupport/mockMealPhotoNative';
import '../testSupport/mockMealSessionDate';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import type { NavigationContainerRefWithCurrent } from '@react-navigation/native';
import { AccessibilityInfo } from 'react-native';
import {
  createNativeRemovalView,
  NativeRemovalViewContext,
} from '../../navigation/navigationNativeRemovalView';
import type { NativeRouteParamList } from '../../navigation/nativeRouteRegistry';
import { useNativeRouteRemoval } from '../../navigation/useNativeRouteRemoval';
import { DietHomeScreen } from '../testSupport/dietHomeScreen';
import { useDietRemovalFocus } from '../dietRemovalFocus';
import { mealPhotoNative } from '../mealPhotoNative';
import { saveDuoMeal } from '../testSupport/dietDuoSupport';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';
import { FakeStackScreen } from '../testSupport/fakeStackScreen';

/**
 * #3412: after a meal is deleted on its detail, the home's `focus` event arrives as the
 * pop starts. The deletion notice must wait until the native stack matches the routes and
 * the deleted detail's own transition has ended, not just the stack list. Synthetic.
 */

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

test('the deletion announcement waits for its own detail transition to end, not the matching stack list', async () => {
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
  let arm!: ReturnType<typeof useDietRemovalFocus>;
  function NativeStack({ popped }: { readonly popped: boolean }) {
    removal = useNativeRouteRemoval({
      navigationRef,
      routes: popped ? [home] : [home, detail],
      ready: true,
      nativeRevision: Number(popped),
      reduceMotion: false,
      onNativeRouteRemovalComplete: view.complete,
    });
    arm = useDietRemovalFocus();
    return null;
  }
  const draw = (popped: boolean) => (
    <DietProviders repository={fixture.repository} session={fixture.session}>
      <NativeRemovalViewContext.Provider value={view}>
        <FakeStackScreen onTop={popped}>
          <NativeStack popped={popped} />
          <DietHomeScreen actions={fixture.actions} />
        </FakeStackScreen>
      </NativeRemovalViewContext.Provider>
    </DietProviders>
  );
  const root = await render(draw(false));
  await screen.findByTestId(`diet-meal-card-${mealId}`, {
    includeHiddenElements: true,
  });
  focus.mockClear();
  // Deleted on its detail: the deletion completes while the detail still covers the home.
  await fixture.repository.deleteMeal(mealId, '2026-12-07T06:00:00.000Z');
  const announce = jest
    .spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions')
    .mockImplementation(() => {});
  const notice = {
    date: fixture.session.getState().date,
    selectionEnded: false,
  };
  await act(async () => {
    arm(fixture.session, detail.key, notice);
    fixture.session.changed({ deletionNotice: notice });
  });
  await screen.findByTestId('diet-empty', { includeHiddenElements: true });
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
    props: expect.objectContaining({ testID: 'diet-title' }),
  });
  expect(announce).toHaveBeenCalledWith('식사를 지웠어요.', { queue: true });
  expect(announce).toHaveBeenCalledTimes(1);
  expect(focus.mock.invocationCallOrder[0]).toBeLessThan(
    announce.mock.invocationCallOrder[0]!,
  );
  announce.mockRestore();
  await root.unmount();
});
