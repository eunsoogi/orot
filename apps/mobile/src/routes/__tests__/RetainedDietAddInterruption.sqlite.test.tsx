import '../../../test-support/mocks/safeArea';
import '../../../test-support/mocks/memoryDatabase';
import '../../diet/testSupport/mockAlbumSelection';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { DeviceEventEmitter } from 'react-native';
import { deferred } from '../../../test-support/deferred';
import type { MealPhotoImportResult } from '../../diet/mealPhotoNative';
import { DietMenuAnalysisContext } from '../../diet/dietMenuAnalysisPorts';
import type { MealMenuRecognitionGate } from '../../diet/mealMenuRecognitionGate';
import { fakeDietMenuAnalysis } from '../../diet/testSupport/dietMenuAnalysisSupport';
import { storedResult } from '../../diet/testSupport/dietTestSupport';
import { photosUnusable } from '../testSupport/retainedDietDayPhotos';
import { notifyLocalDataCleared } from '../../storage/localDataClearEvents';
import { createHarness } from '../testSupport/retainedDietRootFixture';

jest.mock('../AppConversationScene', () => ({ isAppAiRoute: () => false }));
jest.mock('../../storage/nativeProtectedData');
jest.mock('../../diet/mealPhotoNative', () => ({
  ...jest.requireActual('../../diet/mealPhotoNative'),
  mealPhotoNative: jest.fn(),
}));

test('one saved photo opens its meal after inactivity during the automatic analysis check', async () => {
  const f = await createHarness();
  const check = deferred<MealMenuRecognitionGate>();
  const analysis = fakeDietMenuAnalysis();
  analysis.check.mockReturnValueOnce(check.promise);
  const saved = storedResult('c');
  f.store(saved.id);
  jest.mocked(f.native.pickPhotos).mockResolvedValueOnce([saved]);
  const view = await render(
    <DietMenuAnalysisContext.Provider value={() => analysis}>
      {f.root('diet')}
    </DietMenuAnalysisContext.Provider>,
  );
  try {
    await screen.findByTestId(`diet-meal-card-meal-${f.photo.id}`);
    await fireEvent.press(screen.getByTestId('diet-add'));
    await waitFor(() => expect(analysis.check).toHaveBeenCalledTimes(1));
    await act(async () => f.phase('inactive'));
    await act(async () => check.resolve({ status: 'disabled' }));
    expect(f.actions.push).not.toHaveBeenCalled();
    await act(async () => f.phase('active'));
    await waitFor(() => expect(f.actions.push).toHaveBeenCalledTimes(1));
    expect(f.actions.push).toHaveBeenCalledWith('diet-meal');
    expect(f.session.getState().openMealId).toBe(`meal-${saved.id}`);
    expect(f.native.discardPhotos).not.toHaveBeenCalledWith([saved.id]);
  } finally {
    await view.unmount();
    f.close();
  }
});

async function pickTwo() {
  const f = await createHarness();
  const picker = deferred<MealPhotoImportResult[]>();
  jest.mocked(f.native.pickPhotos).mockReturnValueOnce(picker.promise);
  const photos = [storedResult('c'), storedResult('d')];
  const view = await render(f.root('diet'));
  await screen.findByTestId(`diet-meal-card-meal-${f.photo.id}`);
  await fireEvent.press(screen.getByTestId('diet-add'));
  await waitFor(() => expect(f.native.pickPhotos).toHaveBeenCalledTimes(1));
  f.store(...photos.map(photo => photo.id));
  return { ...f, picker, photos, view };
}

test.each(['inactive', 'long inactive', 'background', 'lock'] as const)(
  'photos added during %s wait and open the review once on return',
  async kind => {
    const f = await pickTwo();
    try {
      await act(async () => f.phase('inactive'));
      if (kind === 'lock') await act(async () => f.lock());
      if (kind === 'lock' || kind === 'background')
        await act(async () => f.phase('background'));
      jest.useFakeTimers();
      await act(async () => f.picker.resolve(f.photos));
      await act(async () =>
        jest.advanceTimersByTime(kind === 'long inactive' ? 60_000 : 0),
      );
      jest.useRealTimers();
      expect(f.native.discardPhotos).not.toHaveBeenCalled();
      expect(f.actions.push).not.toHaveBeenCalled();
      if (kind === 'lock') await act(async () => f.unlock());
      await act(async () => f.phase('active'));
      await waitFor(() => expect(f.actions.push).toHaveBeenCalledTimes(1));
      expect(f.actions.push).toHaveBeenCalledWith('diet-review');
      expect(
        f.session.getState().review?.drafts.flatMap(draft => draft.photos),
      ).toHaveLength(2);
      expect(f.native.discardPhotos).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
      await f.view.unmount();
      f.close();
    }
  },
);

test('added photos are discarded when another tab was opened, even after coming back', async () => {
  const f = await pickTwo();
  try {
    await f.view.rerender(f.root('settings'));
    await f.view.rerender(f.root('diet'));
    await act(async () => f.picker.resolve(f.photos));
    await waitFor(() =>
      expect(f.native.discardPhotos).toHaveBeenCalledWith(
        f.photos.map(photo => photo.id),
      ),
    );
    expect(f.actions.push).not.toHaveBeenCalled();
  } finally {
    await f.view.unmount();
    f.close();
  }
});

test('photos waiting for the return say that they cannot be used once the data is cleared', async () => {
  const f = await pickTwo();
  const save = jest.spyOn(f.repository, 'saveDrafts');
  try {
    await act(async () => f.phase('inactive'));
    await act(async () => f.picker.resolve(f.photos));
    await act(async () => notifyLocalDataCleared());
    await act(async () => f.phase('active'));
    expect(await screen.findByText(photosUnusable)).toBeVisible();
    expect(save).not.toHaveBeenCalled();
    expect(f.native.discardPhotos).toHaveBeenCalledWith(
      f.photos.map(photo => photo.id),
    );
    expect(f.actions.push).not.toHaveBeenCalled();
  } finally {
    await f.view.unmount();
    f.close();
  }
});

test.each([false, true])(
  'explicit album cancellation stays silent with later data clear: %s',
  async clear => {
    const f = await pickTwo();
    const save = jest.spyOn(f.repository, 'saveDrafts');
    try {
      const id = jest.mocked(f.native.pickPhotos).mock.calls[0]?.[0];
      await act(async () =>
        DeviceEventEmitter.emit('MealPhotoImportReady', { operationId: id }),
      );
      await fireEvent.press(await screen.findByTestId('diet-import-cancel'));
      expect(f.native.cancelAlbumImport).toHaveBeenCalledWith(id);
      if (clear) await act(async () => notifyLocalDataCleared());
      await act(async () => f.picker.resolve(f.photos));
      await waitFor(() =>
        expect(f.native.discardPhotos).toHaveBeenCalledWith(
          f.photos.map(photo => photo.id),
        ),
      );
      expect(save).not.toHaveBeenCalled();
      expect(f.actions.push).not.toHaveBeenCalled();
      expect(screen.queryByText(photosUnusable)).toBeNull();
    } finally {
      await f.view.unmount();
      f.close();
    }
  },
);
