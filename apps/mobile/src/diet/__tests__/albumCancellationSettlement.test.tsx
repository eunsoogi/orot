import '../testSupport/mockMealPhotoNative';
import '../testSupport/mockAlbumSelection';
import '../../../test-support/mocks/navigationLeaveRegistration';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { deferred } from '../../../test-support/deferred';
import { captureDisplayTransitions } from '../../../test-support/displayTransitions';
import { installOverviewNativeSceneFixture } from '../../routes/overview/testSupport/overviewNativeSceneFixture';
import { DietHomeScreen } from '../testSupport/dietHomeScreen';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';
import { storedResult } from '../testSupport/dietTestSupport';
import { mealPhotoNative } from '../mealPhotoNative';

test.each(['commit', 'rollback'] as const)(
  'cancel keeps an admitted atomic save fenced through %s',
  async mode => {
    const fixture = await dietScreenFixture();
    const photo = storedResult('a');
    fixture.enqueue([photo]);
    jest.mocked(mealPhotoNative).mockReturnValue(fixture.native);
    const gate = deferred<void>();
    const admitted = deferred<void>();
    const originalTransaction = fixture.database.transaction;
    const write = jest.spyOn(fixture.repository, 'saveDrafts');
    jest.spyOn(fixture.database, 'transaction').mockImplementation(operation =>
      originalTransaction(async transaction => {
        let inserted = false;
        await operation({
          ...transaction,
          async execute(query, parameters) {
            const result = await transaction.execute(query, parameters);
            if (query.startsWith('INSERT INTO meal_entries')) inserted = true;
            return result;
          },
        });
        if (inserted) {
          admitted.resolve();
          await gate.promise;
          if (mode === 'rollback')
            throw new Error('synthetic transaction rollback');
        }
      }),
    );
    const restoreAlbumImportFocus = jest.fn();
    Object.assign(fixture.native, { restoreAlbumImportFocus });
    const view = await render(
      <DietProviders repository={fixture.repository} session={fixture.session}>
        <DietHomeScreen actions={fixture.actions} />
      </DietProviders>,
    );
    try {
      await fireEvent.press(await screen.findByTestId('diet-add'));
      await act(async () => admitted.promise);
      expect(write).toHaveBeenCalledTimes(1);
      const cancel = await screen.findByRole('button', {
        name: '사진 추가 취소',
      });
      // Cancel does not abandon the admitted write or reopen the operation guard.
      await fireEvent.press(cancel);
      expect(screen.getByTestId('diet-add')).toBeDisabled();
      expect(restoreAlbumImportFocus).not.toHaveBeenCalled();
      expect(fixture.files.has(photo.id)).toBe(true);
      await fireEvent.press(screen.getByTestId('diet-add'));
      expect(fixture.native.pickPhotos).toHaveBeenCalledTimes(1);
      await act(async () => gate.resolve());
      await waitFor(() =>
        expect(screen.getByTestId('diet-add')).not.toBeDisabled(),
      );
      expect(fixture.actions.push).not.toHaveBeenCalled();
      expect(restoreAlbumImportFocus).toHaveBeenCalledWith('diet-add');
      const stored = await fixture.repository.readMeal(`meal-${photo.id}`);
      if (mode === 'commit') {
        expect(stored?.photos.map(value => value.id)).toEqual([photo.id]);
        expect(fixture.files.has(photo.id)).toBe(true);
      } else {
        expect(stored).toBeNull();
        await waitFor(() => expect(fixture.files.has(photo.id)).toBe(false));
      }
      expect(screen.queryByTestId('diet-notice')).toBeNull();
    } finally {
      gate.resolve();
      await view.unmount();
      fixture.close();
      jest.restoreAllMocks();
    }
  },
);

test('cancelled protected cleanup waits for a real access wake and preserves owned copies', async () => {
  const fixture = await dietScreenFixture();
  const app = captureDisplayTransitions();
  const scene = installOverviewNativeSceneFixture({
    protectedDataAvailable: async () => true,
  });
  const kept = storedResult('b');
  const orphan = storedResult('c');
  fixture.enqueue([kept]);
  // Seed a real committed meal with its exact prepared file.
  jest.mocked(mealPhotoNative).mockReturnValue(fixture.native);
  const view = await render(
    <DietProviders repository={fixture.repository} session={fixture.session}>
      <DietHomeScreen actions={fixture.actions} />
    </DietProviders>,
  );
  try {
    await fireEvent.press(await screen.findByTestId('diet-add'));
    await waitFor(() =>
      expect(fixture.actions.push).toHaveBeenCalledWith('diet-meal'),
    );
    expect(fixture.files.has(kept.id)).toBe(true);
    fixture.store(orphan.id);
    const discard = jest.mocked(fixture.native.discardPhotos);
    discard.mockRejectedValueOnce(new Error('protected storage unavailable'));
    await fixture.repository.discardPhotos([kept.id, orphan.id], true);
    await waitFor(() => expect(discard).toHaveBeenCalledWith([orphan.id]));
    expect(fixture.files.has(orphan.id)).toBe(true);
    await act(async () => scene.unlock());
    await waitFor(() => expect(fixture.files.has(orphan.id)).toBe(false));
    expect(fixture.files.has(kept.id)).toBe(true);
    expect(
      (await fixture.repository.readMeal(`meal-${kept.id}`))?.photos,
    ).toHaveLength(1);
    expect(
      discard.mock.calls.filter(([ids]) => ids.includes(orphan.id)),
    ).toHaveLength(2);
  } finally {
    await view.unmount();
    scene.restore();
    app.restore();
    fixture.close();
    jest.restoreAllMocks();
  }
});
