import '../testSupport/mockMealPhotoNative';
import '../testSupport/mockAlbumSelection';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { captureDisplayTransitions } from '../../../test-support/displayTransitions';
import { installOverviewNativeSceneFixture } from '../../routes/overview/testSupport/overviewNativeSceneFixture';
import {
  NavigationLeaveStateRegistrationProvider,
  type NavigationLeaveStateRegistration,
} from '../../navigation/useNavigationLeaveStateRegistration';
import {
  createNavigationLeaveGuard,
  type NavigationLeaveState,
} from '../../navigation/navigationLeaveGuard';
import { createNavigationController } from '../../navigation/navigationController';
import { DeviceEventEmitter } from 'react-native';
import { MealDetailRoute } from '../MealDetailRoute';
import {
  mealPhotoNative,
  type MealPhotoImportResult,
} from '../mealPhotoNative';
import { saveExportMeal } from '../testSupport/dietExportSupport';
import { DietHomeScreen } from '../testSupport/dietHomeScreen';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';

// Real screens, registration/guard/controller,
// synthetic photo and protected-data source; no actual photo library or device.
test.each([
  'home-never',
  'detail-never',
  'home-protected-no-signal',
  'home-witness-never',
] as const)('offers an explicit cancellation for %s', async mode => {
  const fixture = await dietScreenFixture('2026-12-07');
  const app = captureDisplayTransitions();
  let readable = true;
  let witnessNever = false;
  const availability = jest.fn(async () =>
    witnessNever ? new Promise<boolean>(() => {}) : readable,
  );
  const beforePicker =
    mode === 'home-protected-no-signal' || mode === 'home-witness-never';
  const nativeScene = installOverviewNativeSceneFixture({
    protectedDataAvailable: availability,
  });
  let finish: ((results: MealPhotoImportResult[]) => void) | undefined;
  jest.mocked(mealPhotoNative).mockReturnValue(fixture.native);
  jest.mocked(fixture.native.pickPhotos).mockImplementation(
    () =>
      new Promise(resolve => {
        finish = resolve;
      }),
  );
  const cancelAlbumImport = jest.fn(async () => finish?.([]));
  const restoreAlbumImportFocus = jest.fn();
  Object.assign(fixture.native, { cancelAlbumImport, restoreAlbumImportFocus });
  const detail = mode === 'detail-never';
  if (detail) {
    const meal = await saveExportMeal(fixture, '2026-12-07T03:00:00.000Z', 1);
    fixture.session.update({ openMealId: meal.mealId });
  }
  const controller = createNavigationController<'main' | 'diet-meal'>('main');
  if (detail) controller.push('diet-meal');
  const key = controller.getSnapshot().currentRoute.key;
  const confirm = jest.fn(async () => true);
  let read: (() => NavigationLeaveState) | undefined;
  const register: NavigationLeaveStateRegistration = source => {
    read = source.readState;
    const unsubscribe = controller.registerLeaveGuard(
      key,
      createNavigationLeaveGuard({ readState: source.readState, confirm }),
    );
    return () => {
      unsubscribe();
      if (read === source.readState) read = undefined;
    };
  };
  const Route = detail ? MealDetailRoute : DietHomeScreen;
  const view = await render(
    <NavigationLeaveStateRegistrationProvider registerLeaveState={register}>
      <DietProviders repository={fixture.repository} session={fixture.session}>
        <Route actions={fixture.actions} />
      </DietProviders>
    </NavigationLeaveStateRegistrationProvider>,
  );
  try {
    const addId = detail ? 'diet-meal-add-photo' : 'diet-add';
    const add = await screen.findByTestId(addId);
    await waitFor(() => expect(read?.().canLeave).toBe(true));
    const initialTab = await controller.requestTabSwitch();
    expect(initialTab).toBe(true); // proves actual guard registered and previously allowed
    if (mode === 'home-protected-no-signal') readable = false;
    if (mode === 'home-witness-never') witnessNever = true;
    const beforeAvailability = availability.mock.calls.length;
    await fireEvent.press(add);
    await waitFor(() => expect(read?.().canLeave).toBe(false));
    if (beforePicker) {
      await waitFor(() =>
        expect(availability.mock.calls.length).toBeGreaterThan(
          beforeAvailability,
        ),
      );
      expect(fixture.native.pickPhotos).not.toHaveBeenCalled();
    } else {
      await waitFor(() =>
        expect(fixture.native.pickPhotos).toHaveBeenCalledTimes(1),
      );
      expect(screen.queryByTestId('diet-import-cancel')).toBeNull();
      const id = jest.mocked(fixture.native.pickPhotos).mock.calls[0]?.[0];
      await act(async () =>
        DeviceEventEmitter.emit('MealPhotoImportReady', { operationId: id }),
      );
    }
    const tab = await controller.requestTabSwitch();
    const back = detail ? await controller.requestBack() : null;
    const home = detail ? await controller.requestHome() : null;
    const cancels = screen.queryAllByRole('button', {
      name: '사진 추가 취소',
    });
    // Existing disabled action cannot start a second request. No signal or callback has occurred.
    await fireEvent.press(screen.getByTestId(addId));
    expect(fixture.native.pickPhotos).toHaveBeenCalledTimes(
      beforePicker ? 0 : 1,
    );
    expect(tab).toBe(false);
    if (detail) {
      expect(back).toBe(false);
      expect(home).toBe(false);
    }
    expect(confirm).not.toHaveBeenCalled();
    expect(cancels).toHaveLength(1);
    const oldId = jest.mocked(fixture.native.pickPhotos).mock.calls[0]?.[0];
    await fireEvent.press(cancels[0]!);
    await waitFor(() => expect(read?.().canLeave).toBe(true));
    expect(screen.queryByTestId('diet-import-cancel')).toBeNull();
    expect(cancelAlbumImport).toHaveBeenCalledTimes(beforePicker ? 0 : 1);
    expect(await controller.requestTabSwitch()).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
    expect(restoreAlbumImportFocus).toHaveBeenCalledTimes(1);
    expect(restoreAlbumImportFocus).toHaveBeenCalledWith(addId);
    readable = true;
    witnessNever = false;
    await fireEvent.press(screen.getByTestId(addId));
    await waitFor(() =>
      expect(fixture.native.pickPhotos).toHaveBeenCalledTimes(
        beforePicker ? 1 : 2,
      ),
    );
    if (oldId) {
      await act(async () => {
        DeviceEventEmitter.emit('MealPhotoImportReady', { operationId: oldId });
        DeviceEventEmitter.emit('MealPhotoImportProgress', {
          operationId: oldId,
          done: 3,
          total: 5,
        });
      });
      expect(screen.queryByTestId('diet-import-cancel')).toBeNull();
      expect(screen.queryByTestId('diet-import-progress')).toBeNull();
    }
    if (finish) await act(async () => finish?.([]));
    await waitFor(() => expect(read?.().canLeave).toBe(true));
  } finally {
    // Fixture teardown only: observation above used no provider completion or protection signal.
    if (finish) await act(async () => finish?.([]));
    await view.unmount();
    nativeScene.restore();
    app.restore();
    fixture.close();
    jest.restoreAllMocks();
  }
});
