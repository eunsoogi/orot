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
import { MealReviewRoute } from '../MealReviewRoute';
import {
  mealPhotoNative,
  type MealPhotoImportResult,
} from '../mealPhotoNative';
import { DietHomeScreen } from '../testSupport/dietHomeScreen';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';
import { storedResult } from '../testSupport/dietTestSupport';

// Shared retry cancellation preserves manually edited review groups. Original
// selection uses the actual Home flow; a user merges two groups before retry.
test('a withheld review retry needs cancel without losing manually grouped drafts', async () => {
  const fixture = await dietScreenFixture('2026-12-07');
  const app = captureDisplayTransitions();
  const nativeScene = installOverviewNativeSceneFixture({
    protectedDataAvailable: async () => true,
  });
  const stored = [
    storedResult('a', '2026-12-07T08:00:00'),
    storedResult('b', '2026-12-07T08:10:00'),
    storedResult('d', '2026-12-07T13:00:00'),
    storedResult('e', '2026-12-07T13:10:00'),
  ];
  const failed: MealPhotoImportResult = {
    status: 'failed',
    reason: 'read_failed',
    retryId: 'synthetic-failed-3',
    position: 3,
  };
  fixture.enqueue([stored[0]!, stored[1]!, failed, stored[2]!, stored[3]!]);
  jest.mocked(mealPhotoNative).mockReturnValue(fixture.native);
  let finish: ((results: MealPhotoImportResult[]) => void) | undefined;
  const retryPickedPhotos = jest.fn(
    () =>
      new Promise<MealPhotoImportResult[]>(resolve => {
        finish = resolve;
      }),
  );
  const releasePickedPhotos = jest.fn(async () => undefined);
  const cancelAlbumImport = jest.fn(async () => finish?.([]));
  Object.assign(fixture.native, {
    retryPickedPhotos,
    releasePickedPhotos,
    cancelAlbumImport,
  });
  const controller = createNavigationController<'main' | 'diet-review'>('main');
  const confirm = jest.fn(async () => true);
  let read: (() => NavigationLeaveState) | undefined;
  const register: NavigationLeaveStateRegistration = source => {
    read = source.readState;
    const key = controller.getSnapshot().currentRoute.key;
    const unsubscribe = controller.registerLeaveGuard(
      key,
      createNavigationLeaveGuard({ readState: source.readState, confirm }),
    );
    return () => {
      unsubscribe();
      if (read === source.readState) read = undefined;
    };
  };
  const wrap = (review: boolean) => (
    <NavigationLeaveStateRegistrationProvider registerLeaveState={register}>
      <DietProviders repository={fixture.repository} session={fixture.session}>
        {review ? (
          <MealReviewRoute actions={fixture.actions} />
        ) : (
          <DietHomeScreen actions={fixture.actions} />
        )}
      </DietProviders>
    </NavigationLeaveStateRegistrationProvider>
  );
  const view = await render(wrap(false));
  try {
    await fireEvent.press(await screen.findByTestId('diet-add'));
    await waitFor(() =>
      expect(fixture.actions.push).toHaveBeenCalledWith('diet-review'),
    );
    await waitFor(() => expect(read?.().canLeave).toBe(true));
    expect(fixture.session.getState().review?.drafts).toHaveLength(2);
    controller.push('diet-review');
    await view.rerender(wrap(true));
    await waitFor(() => expect(read?.().canLeave).toBe(true));
    const initialTab = await controller.requestTabSwitch();
    expect(initialTab).toBe(true);
    expect(screen.getAllByTestId(/^diet-review-draft-\d+$/)).toHaveLength(2);
    await fireEvent.press(screen.getByTestId('diet-review-merge-1'));
    expect(screen.getAllByTestId(/^diet-review-draft-\d+$/)).toHaveLength(1);
    const label = screen.getByTestId('diet-review-photo-pager-0').props
      .accessibilityLabel;
    expect(label).toContain('사진 1/4');
    const idsBefore = [...fixture.files].sort();
    expect(idsBefore).toEqual(stored.map(photo => photo.id).sort());
    await fireEvent.press(await screen.findByTestId('diet-album-retry-3'));
    await waitFor(() => expect(retryPickedPhotos).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(read?.().canLeave).toBe(false));
    expect(retryPickedPhotos).toHaveBeenCalledWith(
      ['synthetic-failed-3'],
      expect.any(String),
    );
    const tab = await controller.requestTabSwitch();
    const back = await controller.requestBack();
    const home = await controller.requestHome();
    const cancels = screen.queryAllByRole('button', { name: '사진 추가 취소' });
    expect(tab).toBe(false);
    expect(back).toBe(false);
    expect(home).toBe(false);
    expect(confirm).not.toHaveBeenCalled();
    expect(screen.getAllByTestId(/^diet-review-draft-\d+$/)).toHaveLength(1);
    expect(
      screen.getByTestId('diet-review-photo-pager-0').props.accessibilityLabel,
    ).toEqual(label);
    expect([...fixture.files].sort()).toEqual(idsBefore);
    expect(releasePickedPhotos).not.toHaveBeenCalled();
    expect(screen.getByTestId('diet-review-save')).toBeDisabled();
    expect(fixture.native.pickPhotos).toHaveBeenCalledTimes(1);
    expect(cancels).toHaveLength(1);
    await fireEvent.press(cancels[0]!);
    await waitFor(() => expect(read?.().canLeave).toBe(true));
    expect(cancelAlbumImport).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('diet-import-cancel')).toBeNull();
    expect(screen.getAllByTestId(/^diet-review-draft-\d+$/)).toHaveLength(1);
    expect([...fixture.files].sort()).toEqual(idsBefore);
    expect(releasePickedPhotos).not.toHaveBeenCalled();
    expect(screen.getByTestId('diet-review-save')).not.toBeDisabled();
    await fireEvent.press(screen.getByTestId('diet-album-retry-3'));
    await waitFor(() => expect(retryPickedPhotos).toHaveBeenCalledTimes(2));
    await act(async () => finish?.([]));
    await waitFor(() => expect(read?.().canLeave).toBe(true));
  } finally {
    // Teardown only: no native retry callback occurred during the observations.
    if (finish) await act(async () => finish?.([]));
    await view.unmount();
    nativeScene.restore();
    app.restore();
    fixture.close();
    jest.restoreAllMocks();
  }
});
